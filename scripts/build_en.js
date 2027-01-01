/**
 * Bit.Raiden - English SEO Landing & Hub Pages Generator (/en/)
 *
 * Generates native English indexable pages for Google search ranking,
 * paired bidirectionally via hreflang (pt-BR, en, x-default) with the
 * interactive PT-BR tools and catalog pages using ?lang=en handoff.
 */

import fs from 'fs';
import path from 'path';
import {
    ROOT_DIR,
    escapeHtml,
    stripHtml,
    truncateClean,
    jsonLdString,
    toAbsoluteUrl,
    gitLastMod
} from './seo_lib.js';

export const EN_HREFLANG_PAIRS = [
    { pt: '/', ptFile: 'index.html', en: '/en/', enFile: 'en/index.html', priority: '1.0', changefreq: 'daily' },
    { pt: '/tools.html', ptFile: 'tools.html', en: '/en/tools.html', enFile: 'en/tools.html', priority: '0.8', changefreq: 'weekly' },
    { pt: '/raiden_patcher.html', ptFile: 'raiden_patcher.html', en: '/en/raiden-patcher.html', enFile: 'en/raiden-patcher.html', priority: '0.9', changefreq: 'weekly' },
    { pt: '/hog_extractor.html', ptFile: 'hog_extractor.html', en: '/en/hog-extractor.html', enFile: 'en/hog-extractor.html', priority: '0.8', changefreq: 'weekly' },
    { pt: '/tools/Fully/AFS_STATION.html', ptFile: 'tools/Fully/AFS_STATION.html', en: '/en/afs-audio-station.html', enFile: 'en/afs-audio-station.html', priority: '0.8', changefreq: 'weekly' },
    { pt: '/tools/Fully/TTxT-standalone.html', ptFile: 'tools/Fully/TTxT-standalone.html', en: '/en/ttxt-script-editor.html', enFile: 'en/ttxt-script-editor.html', priority: '0.8', changefreq: 'weekly' },
    { pt: '/projetos.html', ptFile: 'projetos.html', en: '/en/projects.html', enFile: 'en/projects.html', priority: '0.9', changefreq: 'daily' },
    { pt: '/about.html', ptFile: 'about.html', en: '/en/about.html', enFile: 'en/about.html', priority: '0.6', changefreq: 'monthly' }
];

function renderHreflangLinks(baseUrl, pair) {
    const ptHref = `${baseUrl}${pair.pt}`;
    const enHref = `${baseUrl}${pair.en}`;
    return [
        `    <link rel="alternate" hreflang="pt-BR" href="${escapeHtml(ptHref)}" />`,
        `    <link rel="alternate" hreflang="en" href="${escapeHtml(enHref)}" />`,
        `    <link rel="alternate" hreflang="x-default" href="${escapeHtml(enHref)}" />`
    ].join('\n');
}

function renderEnShell(cfg, pair, o) {
    const canonical = `${cfg.baseUrl}${pair.en}`;
    const image = toAbsoluteUrl(cfg.baseUrl, o.image || '/media/bitraiden-studios.png');
    const fullTitle = o.title.includes('Bit.Raiden') ? o.title : `${o.title} | Bit.Raiden`;
    const ld = o.jsonLd ? `\n    <script type="application/ld+json">\n${jsonLdString(o.jsonLd)}\n    </script>\n` : '';
    const hreflangs = renderHreflangLinks(cfg.baseUrl, pair);

    return `<!DOCTYPE html>
<html lang="en">

<head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtml(fullTitle)}</title>

    <meta name="description" content="${escapeHtml(o.description)}" />
    <meta name="keywords" content="${escapeHtml(o.keywords)}" />
    <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1" />
    <meta name="author" content="Bit.Raiden" />
    <link rel="canonical" href="${escapeHtml(canonical)}" />
${hreflangs}
    <meta name="theme-color" content="#020814" />

    <!-- Open Graph -->
    <meta property="og:type" content="${o.ogType || 'website'}" />
    <meta property="og:site_name" content="Bit.Raiden — ROM Hacking &amp; Tools" />
    <meta property="og:locale" content="en_US" />
    <meta property="og:locale:alternate" content="pt_BR" />
    <meta property="og:url" content="${escapeHtml(canonical)}" />
    <meta property="og:title" content="${escapeHtml(fullTitle)}" />
    <meta property="og:description" content="${escapeHtml(o.description)}" />
    <meta property="og:image" content="${escapeHtml(image)}" />
    <meta property="og:image:secure_url" content="${escapeHtml(image)}" />
    <meta property="og:image:alt" content="${escapeHtml(o.imageAlt || o.title)}" />

    <!-- Twitter -->
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:site" content="${escapeHtml(cfg.twitterHandle)}" />
    <meta name="twitter:creator" content="${escapeHtml(cfg.twitterHandle)}" />
    <meta name="twitter:url" content="${escapeHtml(canonical)}" />
    <meta name="twitter:title" content="${escapeHtml(fullTitle)}" />
    <meta name="twitter:description" content="${escapeHtml(o.description)}" />
    <meta name="twitter:image" content="${escapeHtml(image)}" />

    <link rel="apple-touch-icon" sizes="180x180" href="/fav/apple-touch-icon.png" />
    <link rel="icon" type="image/png" sizes="32x32" href="/fav/favicon-32x32.png" />
    <link rel="icon" type="image/png" sizes="16x16" href="/fav/favicon-16x16.png" />
    <link rel="manifest" href="/fav/site.webmanifest" />

    <link rel="stylesheet" href="/css/style.css" />

    <script src="https://www.w3schools.com/lib/w3data.js"></script>
    <script type="text/javascript" src="/scripts/navbar.js"></script>
    <script type="module" src="/scripts/navbar_auth.js"></script>
    <script type="text/javascript" src="/scripts/router.js"></script>
${ld}
    <style>
        .en-crumbs { font-size: 0.85rem; color: var(--text-muted); margin: 1.25rem 0; display: flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; }
        .en-crumbs a { color: #60a5fa; text-decoration: underline; text-underline-offset: 3px; }
        .en-hero { padding: 2.25rem; margin-bottom: 2rem; border-radius: 18px; }
        .en-badge { display: inline-flex; align-items: center; gap: 0.4rem; padding: 0.25rem 0.75rem; border-radius: 99px; font-size: 0.75rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; background: rgba(59,130,246,0.16); border: 1px solid rgba(59,130,246,0.4); color: #93c5fd; margin-bottom: 1rem; }
        .en-cta-row { display: flex; flex-wrap: wrap; gap: 0.85rem; margin-top: 1.5rem; }
        .en-btn-primary { display: inline-flex; align-items: center; gap: 0.5rem; padding: 0.85rem 1.6rem; border-radius: 10px; font-weight: 700; background: linear-gradient(135deg, #3b82f6, #2563eb); color: #ffffff !important; box-shadow: 0 8px 24px rgba(59,130,246,0.35); transition: transform 0.2s, box-shadow 0.2s; }
        .en-btn-primary:hover { transform: translateY(-2px); box-shadow: 0 12px 28px rgba(59,130,246,0.5); }
        .en-btn-secondary { display: inline-flex; align-items: center; gap: 0.5rem; padding: 0.85rem 1.4rem; border-radius: 10px; font-weight: 600; background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.18); color: #f3f4f6 !important; }
        .en-btn-secondary:hover { background: rgba(255,255,255,0.12); border-color: #60a5fa; }
        .en-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 1.25rem; margin-top: 1.25rem; }
        .en-card { display: flex; flex-direction: column; justify-content: space-between; padding: 1.25rem; border-radius: 14px; background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.1); transition: border-color 0.2s, transform 0.2s; }
        .en-card:hover { border-color: rgba(59,130,246,0.5); transform: translateY(-2px); }
        .en-card h3 { font-size: 1.05rem; margin-bottom: 0.5rem; color: #f3f4f6; text-transform: none; }
        .en-card p { font-size: 0.9rem; color: var(--text-muted); line-height: 1.55; margin-bottom: 1rem; }
        .en-card-img { width: 100%; height: 155px; object-fit: cover; border-radius: 10px; margin-bottom: 0.85rem; background: rgba(0,0,0,0.3); }
        .en-tag-row { display: flex; flex-wrap: wrap; gap: 0.4rem; margin-bottom: 0.75rem; }
        .en-tag { font-size: 0.72rem; font-weight: 700; padding: 0.2rem 0.55rem; border-radius: 6px; background: rgba(59,130,246,0.15); color: #93c5fd; border: 1px solid rgba(59,130,246,0.3); }
        .en-tag.gold { background: rgba(250,204,21,0.14); color: #fde047; border-color: rgba(250,204,21,0.35); }
        .en-section { padding: 1.85rem; margin-bottom: 1.75rem; border-radius: 16px; }
        .en-list { display: grid; gap: 0.65rem; margin: 1rem 0; padding-left: 1.2rem; list-style: disc; color: var(--text-muted); }
        .en-faq { display: grid; gap: 1rem; margin-top: 1rem; }
        .en-faq-item { padding: 1rem 1.2rem; border-radius: 12px; background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.08); }
        .en-faq-item h3 { font-size: 0.98rem; text-transform: none; color: #93c5fd; margin-bottom: 0.4rem; }
        .en-faq-item p { font-size: 0.9rem; color: var(--text-muted); margin: 0; }
        .en-subnav { display: flex; flex-wrap: wrap; gap: 0.6rem; margin-bottom: 1.5rem; }
        .en-subnav a { font-size: 0.84rem; padding: 0.4rem 0.85rem; border-radius: 99px; background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.12); color: #e5e7eb; }
        .en-subnav a:hover, .en-subnav a.active { background: rgba(59,130,246,0.2); border-color: #3b82f6; color: #ffffff; }
    </style>
</head>

<body>
    <div w3-include-html="/navbar.html"></div>
    <script>w3IncludeHTML();</script>

    <main class="container">
        <nav class="en-crumbs" aria-label="Breadcrumb">
            <a href="/en/">English Hub</a>
            ${o.crumbs ? o.crumbs.map(c => `&rsaquo; ${c.href ? `<a href="${escapeHtml(c.href)}">${escapeHtml(c.name)}</a>` : `<span>${escapeHtml(c.name)}</span>`}`).join(' ') : ''}
        </nav>

        <div class="en-subnav">
            <a href="/en/" class="${pair.en === '/en/' ? 'active' : ''}">Home</a>
            <a href="/en/raiden-patcher.html" class="${pair.en === '/en/raiden-patcher.html' ? 'active' : ''}">Raiden Web Patcher</a>
            <a href="/en/hog-extractor.html" class="${pair.en === '/en/hog-extractor.html' ? 'active' : ''}">HOG Extractor</a>
            <a href="/en/afs-audio-station.html" class="${pair.en === '/en/afs-audio-station.html' ? 'active' : ''}">AFS Audio Station</a>
            <a href="/en/ttxt-script-editor.html" class="${pair.en === '/en/ttxt-script-editor.html' ? 'active' : ''}">TTxT Script Editor</a>
            <a href="/en/tools.html" class="${pair.en === '/en/tools.html' ? 'active' : ''}">All Tools</a>
            <a href="/en/projects.html" class="${pair.en === '/en/projects.html' ? 'active' : ''}">Projects</a>
            <a href="/en/about.html" class="${pair.en === '/en/about.html' ? 'active' : ''}">About</a>
        </div>

${o.body}
    </main>

    <footer>
        <div w3-include-html="/footer.html">
            <p>
                <span class="footer-copyright">&copy; <b>Bit.Raiden (RomHacking do Raiden)</b> ${new Date().getFullYear()}. All rights reserved.</span>
                <span class="footer-sep">|</span>
                <a href="/en/" class="footer-link">English</a>
                <span class="footer-sep">|</span>
                <a href="/en/about.html" class="footer-link">About</a>
                <span class="footer-sep">|</span>
                <a href="/termos.html?lang=en" class="footer-link" data-no-pjax="true">Terms of Use</a>
                <span class="footer-sep">|</span>
                <a href="/privacidade.html?lang=en" class="footer-link" data-no-pjax="true">Privacy Policy</a>
            </p>
        </div>
        <script>w3IncludeHTML();</script>
    </footer>
</body>

</html>
`;
}

function buildToolLanding({ cfg, pair, name, badge, headline, lead, launchHref, ptHref, features, faqs, appCategory, requirements, keywords, description }) {
    const canonical = `${cfg.baseUrl}${pair.en}`;
    const faqSchema = {
        '@type': 'FAQPage',
        mainEntity: faqs.map(f => ({
            '@type': 'Question',
            name: f.q,
            acceptedAnswer: { '@type': 'Answer', text: f.a }
        }))
    };

    const appSchema = {
        '@type': 'WebApplication',
        name,
        url: canonical,
        applicationCategory: appCategory || 'UtilityApplication',
        operatingSystem: 'Any',
        browserRequirements: requirements || 'Requires modern HTML5 browser',
        inLanguage: 'en',
        isAccessibleForFree: true,
        description,
        image: `${cfg.baseUrl}/media/bitraiden-studios.png`,
        author: { '@type': 'Person', name: 'Bit.Raiden', url: `${cfg.baseUrl}/en/about.html` }
    };

    const body = `
        <section class="glass-panel en-hero">
            <span class="en-badge">${escapeHtml(badge)}</span>
            <h1 class="hero-title">${escapeHtml(headline)}</h1>
            <p class="hero-subtitle" style="margin-top: 0.75rem; max-width: 780px;">${escapeHtml(lead)}</p>
            <div class="en-cta-row">
                <a href="${escapeHtml(launchHref)}" class="en-btn-primary" data-no-pjax="true">Launch ${escapeHtml(name)} (English) &rarr;</a>
                <a href="${escapeHtml(ptHref)}" class="en-btn-secondary" data-no-pjax="true">Open Original PT-BR Version</a>
            </div>
        </section>

        <section class="glass-panel en-section">
            <h2 class="section-title">Key Features</h2>
            <ul class="en-list">
                ${features.map(f => `<li>${escapeHtml(f)}</li>`).join('\n                ')}
            </ul>
        </section>

        <section class="glass-panel en-section">
            <h2 class="section-title">Frequently Asked Questions</h2>
            <div class="en-faq">
                ${faqs.map(f => `
                <div class="en-faq-item">
                    <h3>${escapeHtml(f.q)}</h3>
                    <p>${escapeHtml(f.a)}</p>
                </div>`).join('')}
            </div>
        </section>
    `;

    return renderEnShell(cfg, pair, {
        title: `${name} — Free Online Tool | Bit.Raiden`,
        description,
        keywords,
        crumbs: [
            { name: 'Tools', href: '/en/tools.html' },
            { name }
        ],
        jsonLd: {
            '@context': 'https://schema.org',
            '@graph': [appSchema, faqSchema]
        },
        body
    });
}

export function buildEnglishPages({ projects = [], articles = [], tools = [], cfg }) {
    const outDir = path.join(ROOT_DIR, 'en');
    if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

    const pairsByEn = Object.fromEntries(EN_HREFLANG_PAIRS.map(p => [p.en, p]));
    const today = new Date().toISOString().slice(0, 10);

    // 1. /en/index.html
    {
        const pair = pairsByEn['/en/'];
        const featuredProjects = projects.slice(0, 6);
        const projectCards = featuredProjects.map(p => {
            const title = escapeHtml(p.title || 'Project');
            const platform = escapeHtml(p.platform || 'PS2');
            const prog = escapeHtml((p.progress && p.progress.global) || p.status || 'Mod');
            const img = escapeHtml(p.thumbnail || p.cover || '/media/bitraiden-studios.png');
            const desc = escapeHtml(truncateClean(stripHtml(p.subtitle || p.description || `${title} ROM hacking & translation project`), 115));
            return `
                <a href="/projetos/${escapeHtml(p.id)}.html?lang=en" class="en-card" data-no-pjax="true">
                    <div>
                        <img src="${img}" alt="${title}" class="en-card-img" loading="lazy" />
                        <div class="en-tag-row">
                            <span class="en-tag">${platform}</span>
                            <span class="en-tag gold">${prog}</span>
                        </div>
                        <h3>${title}</h3>
                        <p>${desc}</p>
                    </div>
                    <span style="color:#60a5fa;font-weight:700;font-size:0.85rem;">View Project in English &rarr;</span>
                </a>`;
        }).join('\n');

        const body = `
        <section class="glass-panel en-hero">
            <span class="en-badge">Global ROM Hacking &amp; Browser Utilities</span>
            <h1 class="hero-title">Bit.Raiden — <span class="text-gradient">PS2 &amp; PS1 ROM Hacking</span> &amp; Browser Modding Tools</h1>
            <p class="hero-subtitle" style="margin-top:0.85rem;max-width:820px;">
                Explore zero-install browser tools for PlayStation 2 ISO patching, Dragon Ball Z HOG unpacking, CRI ADX/AFS audio extraction,
                game script translation, and custom console ROM hacking releases.
            </p>
            <div class="en-cta-row">
                <a href="/en/raiden-patcher.html" class="en-btn-primary">Try Raiden Web Patcher &rarr;</a>
                <a href="/en/tools.html" class="en-btn-secondary">Browse All Online Tools</a>
                <a href="/index.html?lang=en" class="en-btn-secondary" data-no-pjax="true">Open Full Portal (Auto-Translated)</a>
            </div>
        </section>

        <section class="glass-panel en-section">
            <h2 class="section-title">Featured Online Browser Tools (100% Client-Side)</h2>
            <p style="color:var(--text-muted);margin-bottom:0.5rem;">Every utility runs locally in your browser with offline PWA support — no server uploads required.</p>
            <div class="en-grid">
                <a href="/en/raiden-patcher.html" class="en-card">
                    <div>
                        <div class="en-tag-row"><span class="en-tag">PS2 ISO</span><span class="en-tag gold">Offline PWA</span></div>
                        <h3>⚡ Raiden Web Patcher</h3>
                        <p>Apply RPT translation patches and mods directly to PlayStation 2 ISO images inside your browser with low RAM usage.</p>
                    </div>
                    <span style="color:#60a5fa;font-weight:700;font-size:0.85rem;">Learn More &amp; Launch &rarr;</span>
                </a>
                <a href="/en/hog-extractor.html" class="en-card">
                    <div>
                        <div class="en-tag-row"><span class="en-tag">DBZ PS2</span><span class="en-tag gold">Unpacker</span></div>
                        <h3>📦 HOG Extractor Online</h3>
                        <p>Unpack .HOG containers, textures, and models from Dragon Ball Z Budokai Tenkaichi / Sparking PS2 titles.</p>
                    </div>
                    <span style="color:#60a5fa;font-weight:700;font-size:0.85rem;">Learn More &amp; Launch &rarr;</span>
                </a>
                <a href="/en/afs-audio-station.html" class="en-card">
                    <div>
                        <div class="en-tag-row"><span class="en-tag">AFS / ADX</span><span class="en-tag gold">Audio</span></div>
                        <h3>🎵 AFS Audio Station</h3>
                        <p>Preview and extract CRI ADX, AHX, and AIX audio tracks from Dreamcast, PS2, and PSP .AFS archives in real time.</p>
                    </div>
                    <span style="color:#60a5fa;font-weight:700;font-size:0.85rem;">Learn More &amp; Launch &rarr;</span>
                </a>
                <a href="/en/ttxt-script-editor.html" class="en-card">
                    <div>
                        <div class="en-tag-row"><span class="en-tag">Scripts</span><span class="en-tag gold">Localization</span></div>
                        <h3>📝 TTxT Script Translator</h3>
                        <p>Side-by-side dialogue translation workbench with visual line-break markers (↵) and custom script delimiters.</p>
                    </div>
                    <span style="color:#60a5fa;font-weight:700;font-size:0.85rem;">Learn More &amp; Launch &rarr;</span>
                </a>
            </div>
        </section>

        <section class="glass-panel en-section">
            <h2 class="section-title">Latest ROM Hacking &amp; Translation Projects (${projects.length})</h2>
            <p style="color:var(--text-muted);">Originally crafted in Portuguese (PT-BR) and browsable worldwide with automatic translation.</p>
            <div class="en-grid">
                ${projectCards}
            </div>
            <div class="en-cta-row">
                <a href="/en/projects.html" class="en-btn-secondary">View All ${projects.length} Projects &rarr;</a>
            </div>
        </section>
        `;

        const html = renderEnShell(cfg, pair, {
            title: 'Bit.Raiden — PS2 ROM Hacking, Mods & Online Browser Tools',
            description: 'Free browser-based PlayStation 2 ROM hacking tools (Raiden Web Patcher, DBZ HOG Extractor, AFS Audio Station, TTxT Script Editor) and PS2/PS1 game translation projects.',
            keywords: 'ps2 romhacking, ps2 iso patcher online, hog extractor dbz, afs audio extractor, adx player online, rom hacking tools, bitraiden, bitmundo',
            jsonLd: {
                '@context': 'https://schema.org',
                '@graph': [
                    {
                        '@type': 'WebSite',
                        '@id': `${cfg.baseUrl}/en/#website`,
                        url: `${cfg.baseUrl}/en/`,
                        name: 'Bit.Raiden — ROM Hacking & Tools',
                        inLanguage: 'en',
                        description: 'Online PS2/PS1 ROM hacking tools and game translation projects by Bit.Raiden.',
                        publisher: { '@id': `${cfg.baseUrl}/#organization` }
                    }
                ]
            },
            body
        });
        fs.writeFileSync(path.join(ROOT_DIR, pair.enFile), html, 'utf-8');
    }

    // 2. /en/raiden-patcher.html
    {
        const pair = pairsByEn['/en/raiden-patcher.html'];
        const html = buildToolLanding({
            cfg,
            pair,
            name: 'Raiden Web Patcher',
            badge: 'PS2 ISO Patcher • Browser & Offline PWA',
            headline: 'Raiden Web Patcher — Patch PlayStation 2 ISOs Online',
            lead: 'Apply RPT translation patches and mods to PlayStation 2 ISO files directly in your browser. Zero server uploads, streaming ISO9660/UDF support, and low RAM footprint.',
            launchHref: '/raiden_patcher.html?lang=en',
            ptHref: '/raiden_patcher.html',
            appCategory: 'UtilityApplication',
            requirements: 'Requires modern browser with HTML5 File System / WebAssembly support',
            keywords: 'ps2 iso patcher online, apply rpt patch in browser, ps2 mod patcher no install, raiden web patcher, iso9660 patcher',
            description: 'Apply RPT patches and game translation mods to PlayStation 2 ISO images directly in your web browser without installing software or uploading files.',
            features: [
                '100% local processing in your browser — your ISO never leaves your computer.',
                'Supports RPT delta/VCDIFF patch packages and ISO9660 file replacement.',
                'MD5/SHA-256 verification inside Web Workers for fast, accurate checksum checks.',
                'Installable as an offline Progressive Web App (PWA) on Windows, macOS, Linux, and Android.'
            ],
            faqs: [
                {
                    q: 'Do I need to upload my PS2 ISO to a server?',
                    a: 'No. All ISO reading, checksum verification, and patching happen 100% locally on your device using browser APIs.'
                },
                {
                    q: 'What patch formats does Raiden Web Patcher support?',
                    a: 'It natively handles Bit.Raiden RPT packages (VCDIFF delta and ISO file replacement/injection) built for PlayStation 2 ISO9660/UDF discs.'
                },
                {
                    q: 'Can I use it offline?',
                    a: 'Yes! Once opened, you can install Raiden Web Patcher as an offline PWA directly from your browser.'
                }
            ]
        });
        fs.writeFileSync(path.join(ROOT_DIR, pair.enFile), html, 'utf-8');
    }

    // 3. /en/hog-extractor.html
    {
        const pair = pairsByEn['/en/hog-extractor.html'];
        const html = buildToolLanding({
            cfg,
            pair,
            name: 'HOG Extractor Online',
            badge: 'Dragon Ball Z PS2 Modding Tool',
            headline: 'HOG Extractor Online — Unpack DBZ PlayStation 2 .HOG Files',
            lead: 'Inspect and extract textures, character models, and assets from Dragon Ball Z Budokai Tenkaichi / Sparking .HOG archives right inside your browser.',
            launchHref: '/hog_extractor.html?lang=en',
            ptHref: '/hog_extractor.html',
            appCategory: 'UtilityApplication',
            keywords: 'hog extractor online, dragon ball z hog unpacker, dbz budokai tenkaichi modding tools, extract hog ps2 browser',
            description: 'Extract .HOG archives, textures, and models from Dragon Ball Z PlayStation 2 games online directly in your browser.',
            features: [
                'Instant .HOG archive parsing directly inside the browser with zero software setup.',
                'Built for Dragon Ball Z PlayStation 2 modding workflows.',
                'Works offline as a lightweight PWA once loaded.'
            ],
            faqs: [
                {
                    q: 'Which games use .HOG files?',
                    a: 'PlayStation 2 Dragon Ball Z titles (such as the Budokai Tenkaichi / Sparking! series) store character, stage, and texture assets inside .HOG containers.'
                },
                {
                    q: 'Is my file uploaded anywhere?',
                    a: 'No. Extraction runs completely client-side in JavaScript.'
                }
            ]
        });
        fs.writeFileSync(path.join(ROOT_DIR, pair.enFile), html, 'utf-8');
    }

    // 4. /en/afs-audio-station.html
    {
        const pair = pairsByEn['/en/afs-audio-station.html'];
        const html = buildToolLanding({
            cfg,
            pair,
            name: 'AFS Audio Station',
            badge: 'CRI ADX / AHX / AIX Audio Player & Extractor',
            headline: 'AFS Audio Station — Extract & Play PS2, Dreamcast & PSP AFS Audio',
            lead: 'Open .AFS sound archives in your browser, preview CRI ADX, AHX, and AIX audio tracks with loop support, and export clean tracks locally.',
            launchHref: '/tools/Fully/AFS_STATION.html?lang=en',
            ptHref: '/tools/Fully/AFS_STATION.html',
            appCategory: 'MultimediaApplication',
            requirements: 'Requires modern browser with Web Audio API',
            keywords: 'afs audio extractor online, cri adx player online, ahx audio extractor, ps2 afs unpacker, dreamcast afs audio',
            description: 'Browse, play, and extract CRI ADX, AHX, and AIX tracks inside .AFS audio containers for Dreamcast, PlayStation 2, and PSP games online.',
            features: [
                'Built-in Web Audio API decoder for CRI ADX, AHX, and AIX streams.',
                'Supports Dreamcast, PlayStation 2, and PSP .AFS sound banks.',
                'Inspect loop points, sample rates, and export individual or batched tracks.'
            ],
            faqs: [
                {
                    q: 'What audio codecs are supported inside .AFS archives?',
                    a: 'AFS Audio Station decodes and previews CRI ADX, AHX, and AIX audio tracks directly via the Web Audio API.'
                },
                {
                    q: 'Does it work on mobile and offline?',
                    a: 'Yes, it runs locally in modern desktop/mobile browsers and supports offline PWA installation.'
                }
            ]
        });
        fs.writeFileSync(path.join(ROOT_DIR, pair.enFile), html, 'utf-8');
    }

    // 5. /en/ttxt-script-editor.html
    {
        const pair = pairsByEn['/en/ttxt-script-editor.html'];
        const html = buildToolLanding({
            cfg,
            pair,
            name: 'TTxT Script Translator',
            badge: 'ROM Hacking Script & Dialogue Workbench',
            headline: 'TTxT Script Editor — Translate Game Dialogues Online',
            lead: 'A dedicated browser workshop for ROM hacking script translation featuring visual line-break glyphs (↵), side-by-side original vs. translated comparison, and customizable dialogue presets.',
            launchHref: '/tools/Fully/TTxT-standalone.html?lang=en',
            ptHref: '/tools/Fully/TTxT-standalone.html',
            appCategory: 'UtilityApplication',
            keywords: 'rom hacking script editor, game dialogue translator online, ttxt script tool, ps2 text translation editor',
            description: 'Browser-based script translation editor for ROM hackers featuring visual line breaks (↵), side-by-side dialogue editing, and custom separation models.',
            features: [
                'Visual amber line-break glyph (↵) preserves exact in-game line wrapping.',
                'Two-column workbench comparing original script lines alongside your translation.',
                'Customizable separator rules and presets for different game script dumps.'
            ],
            faqs: [
                {
                    q: 'Why use TTxT instead of a regular text editor?',
                    a: 'Game scripts rely on strict line breaks and block delimiters. TTxT makes every line break explicit and keeps original and translated strings aligned side by side.'
                },
                {
                    q: 'Can I use TTxT offline?',
                    a: 'Yes, TTxT is cached by the Bit.Raiden Service Worker and can be installed as a standalone offline app.'
                }
            ]
        });
        fs.writeFileSync(path.join(ROOT_DIR, pair.enFile), html, 'utf-8');
    }

    // 6. /en/tools.html
    {
        const pair = pairsByEn['/en/tools.html'];
        const toolCards = tools.slice(0, 60).map(t => {
            const name = escapeHtml(t.name || 'Tool');
            const desc = escapeHtml(truncateClean(stripHtml(t.description || ''), 130));
            const type = escapeHtml(t.type || 'Utility');
            const target = escapeHtml(t.target || 'PS2 / Retro');
            const url = escapeHtml(t.url || '/tools.html?lang=en');
            return `
                <div class="en-card">
                    <div>
                        <div class="en-tag-row">
                            <span class="en-tag">${type}</span>
                            <span class="en-tag gold">${target}</span>
                        </div>
                        <h3>${name}</h3>
                        <p>${desc || 'ROM hacking and modding utility cataloged by Bit.Raiden.'}</p>
                    </div>
                    <a href="${url}" target="_blank" rel="noopener noreferrer" style="color:#60a5fa;font-weight:700;font-size:0.85rem;">${t.isOnline ? 'Run Online' : 'Open / Download'} &rarr;</a>
                </div>`;
        }).join('\n');

        const body = `
        <section class="glass-panel en-hero">
            <span class="en-badge">ROM Hacking Arsenal (${tools.length} Utilities)</span>
            <h1 class="hero-title">PS2, PS1 &amp; Retro <span class="text-gradient">ROM Hacking Tools</span></h1>
            <p class="hero-subtitle" style="margin-top:0.75rem;max-width:800px;">
                Curated utilities for ISO patching, AFS audio extraction, .HOG unpacking, texture editing, and script localization.
            </p>
            <div class="en-cta-row">
                <a href="/tools.html?lang=en" class="en-btn-primary" data-no-pjax="true">Open Interactive Tools Catalog (English) &rarr;</a>
                <a href="/en/raiden-patcher.html" class="en-btn-secondary">Raiden Web Patcher</a>
            </div>
        </section>

        <section class="glass-panel en-section">
            <h2 class="section-title">Cataloged Tools</h2>
            <div class="en-grid">
                ${toolCards}
            </div>
        </section>
        `;

        const html = renderEnShell(cfg, pair, {
            title: 'PS2 & Retro ROM Hacking Tools Online | Bit.Raiden',
            description: 'Complete directory of PS2, PS1, Dreamcast, and retro ROM hacking tools: ISO patchers, AFS audio extractors, HOG unpackers, texture tools, and script editors.',
            keywords: 'ps2 modding tools, rom hacking utilities, ccs explorer, afs audio extractor, raiden web patcher, hog extractor',
            crumbs: [{ name: 'Tools' }],
            jsonLd: {
                '@context': 'https://schema.org',
                '@type': 'CollectionPage',
                name: 'Bit.Raiden ROM Hacking Tools',
                url: `${cfg.baseUrl}${pair.en}`,
                inLanguage: 'en',
                description: 'Directory of PS2 and retro game modding utilities.'
            },
            body
        });
        fs.writeFileSync(path.join(ROOT_DIR, pair.enFile), html, 'utf-8');
    }

    // 7. /en/projects.html
    {
        const pair = pairsByEn['/en/projects.html'];
        const cards = projects.map(p => {
            const title = escapeHtml(p.title || 'Project');
            const platform = escapeHtml(p.platform || 'PlayStation 2');
            const status = escapeHtml((p.progress && p.progress.global) || p.status || 'Mod');
            const img = escapeHtml(p.thumbnail || p.cover || '/media/bitraiden-studios.png');
            const desc = escapeHtml(truncateClean(stripHtml(p.subtitle || p.description || ''), 125));
            return `
                <a href="/projetos/${escapeHtml(p.id)}.html?lang=en" class="en-card" data-no-pjax="true">
                    <div>
                        <img src="${img}" alt="${title}" class="en-card-img" loading="lazy" />
                        <div class="en-tag-row">
                            <span class="en-tag">${platform}</span>
                            <span class="en-tag gold">${status}</span>
                        </div>
                        <h3>${title}</h3>
                        <p>${desc || `${title} ROM hacking and localization project for ${platform}.`}</p>
                    </div>
                    <span style="color:#60a5fa;font-weight:700;font-size:0.85rem;">Open Project Page (English) &rarr;</span>
                </a>`;
        }).join('\n');

        const body = `
        <section class="glass-panel en-hero">
            <span class="en-badge">${projects.length} Cataloged Releases</span>
            <h1 class="hero-title">ROM Hacking &amp; <span class="text-gradient">Translation Projects</span></h1>
            <p class="hero-subtitle" style="margin-top:0.75rem;max-width:800px;">
                Browse all PlayStation 2, PlayStation 1, and classic console mods and PT-BR localization projects — click any release to read changelogs, screenshots, and patches automatically translated to English.
            </p>
            <div class="en-cta-row">
                <a href="/projetos.html?lang=en" class="en-btn-primary" data-no-pjax="true">Open Interactive Filterable Catalog &rarr;</a>
            </div>
        </section>

        <section class="glass-panel en-section">
            <h2 class="section-title">All Projects</h2>
            <div class="en-grid">
                ${cards}
            </div>
        </section>
        `;

        const html = renderEnShell(cfg, pair, {
            title: 'PS2 & PS1 ROM Hacking & Translation Projects | Bit.Raiden',
            description: 'Catalog of PlayStation 2 and PlayStation 1 ROM hacking mods and translation patches by Bit.Raiden, including Naruto Ultimate Ninja, Alundra 2, Genji, and more.',
            keywords: 'ps2 rom hacking projects, naruto ultimate ninja 5 ps2 mod, alundra 2 translation, ps2 patches, bitraiden projects',
            crumbs: [{ name: 'Projects' }],
            jsonLd: {
                '@context': 'https://schema.org',
                '@type': 'CollectionPage',
                name: 'Bit.Raiden ROM Hacking Projects',
                url: `${cfg.baseUrl}${pair.en}`,
                inLanguage: 'en',
                description: 'Catalog of PlayStation 2 and PlayStation 1 ROM hacking and translation projects.'
            },
            body
        });
        fs.writeFileSync(path.join(ROOT_DIR, pair.enFile), html, 'utf-8');
    }

    // 8. /en/about.html
    {
        const pair = pairsByEn['/en/about.html'];
        const body = `
        <section class="glass-panel en-hero">
            <span class="en-badge">Developer &amp; Reverse Engineer</span>
            <h1 class="hero-title">About <span class="text-gradient">Bit.Raiden</span></h1>
            <p class="hero-subtitle" style="margin-top:0.75rem;max-width:780px;">
                Creator of the Bit.Raiden / BitMundo portal — developing client-side browser tools for PlayStation 2 modding, reverse engineering game file formats, and leading console localization projects.
            </p>
            <div class="en-cta-row">
                <a href="https://github.com/MiguelQueiroz010" target="_blank" rel="noopener noreferrer" class="en-btn-primary">GitHub Profile &rarr;</a>
                <a href="https://discord.gg/830475579336949770" target="_blank" rel="noopener noreferrer" class="en-btn-secondary">Join Discord Community</a>
                <a href="/about.html?lang=en" class="en-btn-secondary" data-no-pjax="true">View Full Bio (Auto-Translated)</a>
            </div>
        </section>

        <section class="glass-panel en-section">
            <h2 class="section-title">What We Build</h2>
            <ul class="en-list">
                <li><strong>Zero-Install Browser Tools:</strong> WebAssembly &amp; File API utilities like Raiden Web Patcher, HOG Extractor, AFS Audio Station, and TTxT.</li>
                <li><strong>Reverse Engineering &amp; Documentation:</strong> Researching PS2/PS1 container formats, compression schemes, and script tables.</li>
                <li><strong>Community Translations:</strong> Delivering polished fan localizations and quality-of-life mods for classic PlayStation titles.</li>
            </ul>
        </section>
        `;

        const html = renderEnShell(cfg, pair, {
            title: 'About Bit.Raiden — PS2 ROM Hacker & Tool Developer',
            description: 'Learn about Bit.Raiden (Miguel Queiroz): creator of Raiden Web Patcher, HOG Extractor, AFS Audio Station, and PlayStation ROM hacking projects.',
            keywords: 'bitraiden, miguel queiroz, ps2 rom hacker, bitmundo creator, romhacking developer',
            ogType: 'profile',
            crumbs: [{ name: 'About' }],
            jsonLd: {
                '@context': 'https://schema.org',
                '@type': 'ProfilePage',
                mainEntity: {
                    '@type': 'Person',
                    name: 'Bit.Raiden',
                    alternateName: ['Raiden', 'Miguel Queiroz'],
                    url: `${cfg.baseUrl}${pair.en}`,
                    image: `${cfg.baseUrl}/media/Logotipo%20redondo.png`,
                    description: 'Translator, Software Developer, and PS2/PS1 ROM Hacker.',
                    sameAs: [
                        'https://github.com/MiguelQueiroz010',
                        'https://discord.gg/830475579336949770'
                    ]
                }
            },
            body
        });
        fs.writeFileSync(path.join(ROOT_DIR, pair.enFile), html, 'utf-8');
    }

    const entries = EN_HREFLANG_PAIRS.map(p => ({
        loc: `${cfg.baseUrl}${p.en}`,
        lastmod: p.en === '/en/' || p.en === '/en/projects.html' || p.en === '/en/tools.html'
            ? today
            : gitLastMod(p.ptFile),
        priority: p.priority,
        changefreq: p.changefreq,
        alternates: [
            { hreflang: 'pt-BR', href: `${cfg.baseUrl}${p.pt}` },
            { hreflang: 'en', href: `${cfg.baseUrl}${p.en}` },
            { hreflang: 'x-default', href: `${cfg.baseUrl}${p.en}` }
        ]
    }));

    console.log(`[SSG] Generated ${entries.length} English SEO landing pages in /en/.`);
    return { entries };
}
