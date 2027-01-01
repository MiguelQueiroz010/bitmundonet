// Navbar Scroll Logic (Seamless Fixed/Relative)
window.addEventListener('scroll', scrollFunction);

let bannerThreshold = 0;
let isFixed = false;

function scrollFunction() {
  const scrollPos = window.scrollY || document.documentElement.scrollTop;
  const navbar = document.getElementById("navbar");
  const head = document.getElementById("head");
  const backToTop = document.getElementById("back-to-top");

  if (head && head.offsetHeight > 0) {
    bannerThreshold = head.offsetHeight;
  }

  const threshold = bannerThreshold || 400;
  const navStripHeight = 70;

  // 1. Back-to-Top Button Synchronized
  if (backToTop) {
    if (scrollPos > threshold) {
      backToTop.classList.add("show");
      backToTop.style.opacity = "1";
      backToTop.style.visibility = "visible";
      backToTop.style.transform = "translateY(0) scale(1)";
    } else {
      backToTop.classList.remove("show");
      backToTop.style.opacity = "0";
      backToTop.style.visibility = "hidden";
      backToTop.style.transform = "translateY(30px) scale(0.7)";
    }
  }

  // 2. Seamless Logic (Sticky Strip)
  const navStrip = document.querySelector(".nav-bar-strip");

  if (navbar && head && navStrip) {
    // When the scroll passes the banner height (threshold), we fix the strip
    if (scrollPos > threshold && !isFixed) {
      isFixed = true;

      // Fix the strip to the top
      navStrip.style.position = "fixed";
      navStrip.style.top = "0";
      navStrip.style.left = "0";
      navStrip.style.width = "100%";
      navStrip.style.zIndex = "1000";
      navStrip.style.boxShadow = "0 4px 20px rgba(0,0,0,0.5)"; // Add shadow for visibility

      // Add padding to the parent container to prevent content jump
      // transform the navbar container into a placeholder of the same height as the strip
      navbar.style.paddingBottom = navStripHeight + "px";

      document.body.classList.add("nav-scrolled");

    } else if (scrollPos <= threshold && isFixed) {
      isFixed = false;

      // Reset strip to normal flow
      navStrip.style.position = "relative";
      navStrip.style.top = "auto";
      navStrip.style.left = "auto";
      navStrip.style.width = "100%";
      navStrip.style.boxShadow = "none";

      // Remove placeholder padding
      navbar.style.paddingBottom = "0";

      document.body.classList.remove("nav-scrolled");
    }
  }
}

// Initial check on load
window.addEventListener('load', scrollFunction);

// Global Click Handler for Back-to-Top
document.addEventListener('click', (e) => {
  if (e.target.closest('#back-to-top')) {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
});

// Admin Icon Click Handler
document.addEventListener('click', (e) => {
  if (e.target.closest('#admin-icon')) {
    window.location.href = '/admin_login.html';
  }
});




function dropdown() {
  const dropdownMenu = document.getElementById("dropdown");
  const mobileToggle = document.getElementById("mobile_dropdown");
  const mobileLogo = document.getElementById("mobile_logo");
  const youtubeGallery = document.getElementById("youtube-galleryM");
  const navStrip = document.querySelector(".nav-bar-strip");

  if (!dropdownMenu) return;

  const isActive = dropdownMenu.classList.contains("active");

  if (navStrip) {
    navStrip.style.transition = "opacity 0.3s ease, visibility 0.3s ease";
  }

  if (isActive) {
    // Closing
    dropdownMenu.classList.remove("active");
    document.body.style.overflow = "auto";
    if (mobileToggle) mobileToggle.style.display = "block";
    if (youtubeGallery) youtubeGallery.style.display = "inline";

    // Restore Navbar
    if (navStrip) {
      navStrip.style.opacity = "1";
      navStrip.style.visibility = "visible";
    }
    // Restore dropdown position
    dropdownMenu.style.top = "";
    dropdownMenu.style.height = "";
    dropdownMenu.style.paddingTop = "";
  }
  else {
    // Opening
    dropdownMenu.classList.add("active");
    document.body.style.overflow = "hidden";
    if (mobileToggle) mobileToggle.style.display = "none";
    if (youtubeGallery) youtubeGallery.style.display = "none";

    // Hide Navbar
    if (navStrip) {
      navStrip.style.opacity = "0";
      navStrip.style.visibility = "hidden";
    }
    // Expand dropdown to cover screen
    dropdownMenu.style.top = "0";
    dropdownMenu.style.height = "100vh";
    // Add safer padding for the close button
    dropdownMenu.style.paddingTop = "2rem";
  }
}

// ══════════════════════════════════════════════════
// FLOW MENU — NAVBAR FERRAMENTAS
// ══════════════════════════════════════════════════

const DEFAULT_NAVBAR_TOOLS = [
  { title: "Raiden Web Patcher", url: "/raiden_patcher.html", icon: "⚡" },
  { title: "HOG Extractor (DBZ)", url: "/hog_extractor.html", icon: "📦" },
  { title: "AFS Audio Station", url: "/tools/Fully/AFS_STATION.html", icon: "🎵" },
  { title: "TTxT Tradutor", url: "/tools/Fully/TTxT-standalone.html", icon: "📝" }
];

window.toggleMobileTools = function(e) {
  if (e) {
    e.preventDefault();
    e.stopPropagation();
  }
  const group = document.getElementById('mobile-tools-group');
  if (group) {
    group.classList.toggle('open');
  }
};

function escapeNavHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderNavbarFlowMenu(toolsList) {
  const pcContainer = document.getElementById("tools-flow-items");
  const mobileContainer = document.getElementById("mobile-tools-flow-items");

  // Filter valid (non-empty) options and limit to max 7
  const validTools = (toolsList || [])
    .filter(t => t && typeof t.title === 'string' && t.title.trim() !== '' && typeof t.url === 'string' && t.url.trim() !== '')
    .slice(0, 7);

  if (pcContainer) {
    if (validTools.length === 0) {
      pcContainer.innerHTML = `
        <div style="padding: 0.6rem 0.8rem; font-size: 0.75rem; color: rgba(255,255,255,0.4); text-align: center;">
          Nenhuma ferramenta configurada
        </div>
      `;
    } else {
      const curPath = window.location.pathname.toLowerCase();
      pcContainer.innerHTML = validTools.map(t => {
        const isImg = t.icon && (t.icon.startsWith('http://') || t.icon.startsWith('https://') || t.icon.startsWith('/'));
        const iconMarkup = isImg
          ? `<img src="${escapeNavHtml(t.icon)}" alt="" onerror="this.outerHTML='🛠️'">`
          : `<span>${escapeNavHtml(t.icon || '🛠️')}</span>`;

        const toolUrl = (t.url || '').toLowerCase();
        const isActive = curPath === toolUrl || (toolUrl !== '/' && curPath.endsWith(toolUrl));

        return `
          <a href="${escapeNavHtml(t.url)}" class="flow-menu-item ${isActive ? 'active' : ''}" data-no-pjax="true">
            <span class="flow-item-icon">${iconMarkup}</span>
            <div class="flow-item-content">
              <span class="flow-item-name">${escapeNavHtml(t.title)}</span>
              <span class="flow-item-sub">Abrir ferramenta</span>
            </div>
            <span class="flow-item-arrow">→</span>
          </a>
        `;
      }).join('');
    }
  }

  if (mobileContainer) {
    if (validTools.length === 0) {
      mobileContainer.innerHTML = `
        <div style="padding: 0.4rem 0.6rem; font-size: 0.75rem; color: rgba(255,255,255,0.4);">
          Nenhuma ferramenta configurada
        </div>
      `;
    } else {
      const curPath = window.location.pathname.toLowerCase();
      mobileContainer.innerHTML = validTools.map(t => {
        const isImg = t.icon && (t.icon.startsWith('http://') || t.icon.startsWith('https://') || t.icon.startsWith('/'));
        const iconMarkup = isImg
          ? `<img src="${escapeNavHtml(t.icon)}" alt="" style="width: 18px; height: 18px; object-fit: contain;" onerror="this.outerHTML='🛠️'">`
          : `<span>${escapeNavHtml(t.icon || '🛠️')}</span>`;

        const toolUrl = (t.url || '').toLowerCase();
        const isActive = curPath === toolUrl || (toolUrl !== '/' && curPath.endsWith(toolUrl));

        return `
          <a href="${escapeNavHtml(t.url)}" class="mobile-flow-item ${isActive ? 'active' : ''}" data-no-pjax="true">
            <span class="flow-item-icon">${iconMarkup}</span>
            <span>${escapeNavHtml(t.title)}</span>
          </a>
        `;
      }).join('');
    }
  }
}

async function syncNavbarToolsFromFirestore() {
  try {
    const { dbPromise } = await import('/scripts/db-context.js');
    const db = await dbPromise;
    const { doc, getDoc, onSnapshot } = await import("https://www.gstatic.com/firebasejs/9.17.1/firebase-firestore.js");
    const siteConfigRef = doc(db, "articles", "site_config_main");

    // Real-time synchronization: updates without needing manual page refreshes
    if (typeof onSnapshot === 'function') {
      onSnapshot(siteConfigRef, (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          if (Array.isArray(data.navbar_tools)) {
            localStorage.setItem('bitmundo_navbar_tools', JSON.stringify(data.navbar_tools));
            renderNavbarFlowMenu(data.navbar_tools);
          }
        }
      }, (err) => {
        console.warn("Firestore onSnapshot error:", err);
      });
    } else {
      const snap = await getDoc(siteConfigRef);
      if (snap.exists()) {
        const data = snap.data();
        if (Array.isArray(data.navbar_tools)) {
          localStorage.setItem('bitmundo_navbar_tools', JSON.stringify(data.navbar_tools));
          renderNavbarFlowMenu(data.navbar_tools);
        }
      }
    }
  } catch (err) {
    console.debug("Firestore sync info:", err);
  }
}

function initBitCamera() {
  const scene = document.querySelector('#backWall .bit-scene');
  const banner = scene?.closest('.banner-container');
  if (!banner || scene.dataset.ready) return;
  scene.dataset.ready = 'true';

  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let frame = 0;
  let x, y;
  function reset() {
    cancelAnimationFrame(frame);
    frame = 0;
    scene.style.removeProperty('transform');
  }
  function move() {
    frame = 0;
    const rect = banner.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dx = 2 * (x - rect.left) / rect.width - 1;
    const dy = 2 * (y - rect.top) / rect.height - 1;
    // Rotate around the logo plane so nearer layers travel further.
    scene.style.transform = `rotateX(${dy * 3.6}deg) rotateY(${-dx * 5}deg)`;
  }
  banner.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' || reduced.matches) return;
    x = event.clientX;
    y = event.clientY;
    if (!frame) frame = requestAnimationFrame(move);
  });
  banner.addEventListener('pointerleave', reset);
  banner.addEventListener('pointercancel', reset);
  reduced.addEventListener('change', reset);
}

window.initNavbarTools = function() {
  const tryRender = () => {
    initBitCamera();
    const pcContainer = document.getElementById("tools-flow-items");
    const mobileContainer = document.getElementById("mobile-tools-flow-items");
    if (!pcContainer && !mobileContainer) return false;

    // Render cached or default immediately
    let initialTools = DEFAULT_NAVBAR_TOOLS;
    const cached = localStorage.getItem('bitmundo_navbar_tools');
    if (cached) {
      try {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) {
          initialTools = parsed;
        }
      } catch(e) {}
    }

    renderNavbarFlowMenu(initialTools);
    syncNavbarToolsFromFirestore();
    if (window.BitMundoTranslator && typeof window.BitMundoTranslator.initUI === 'function') {
      window.BitMundoTranslator.initUI();
    }
    return true;
  };

  if (!tryRender()) {
    let attempts = 0;
    const interval = setInterval(() => {
      attempts++;
      if (tryRender() || attempts > 100) {
        clearInterval(interval);
      }
    }, 50);
  }
};

// Global MutationObserver to instantly detect when navbar HTML is injected
try {
  const navObserver = new MutationObserver(() => {
    const pc = document.getElementById("tools-flow-items");
    if (pc && pc.children.length === 0) {
      window.initNavbarTools();
    }
  });
  navObserver.observe(document.documentElement, { childList: true, subtree: true });
} catch(e) {}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', window.initNavbarTools);
} else {
  window.initNavbarTools();
}

// Auto-register PWA Service Worker globally for offline tool support
try {
  if (!document.querySelector('link[rel="manifest"]')) {
    const m = document.createElement('link');
    m.rel = 'manifest';
    m.href = '/fav/site.webmanifest';
    document.head.appendChild(m);
  }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
  }
} catch(e) {}

// Load Unified Multi-Language Translator globally on public pages
try {
  const curPath = (window.location.pathname || '').toLowerCase();
  if (!curPath.includes('admin_login') && !curPath.includes('admin_dashboard')) {
    if (!document.querySelector('script[src*="translator.js"]')) {
      const trScript = document.createElement('script');
      trScript.src = '/scripts/translator.js';
      trScript.defer = true;
      (document.head || document.documentElement).appendChild(trScript);
    }
  }
} catch(e) {}

// Automatically initialize push notification prompt/sync on site access
const isLocalEnv = ['localhost', '127.0.0.1', '172.'].some(ip => location.hostname.includes(ip));
const scriptToImport = isLocalEnv ? '/scripts/notifications.template.js' : '/scripts/notifications.js';

import(scriptToImport)
    .catch(() => import('/scripts/notifications.template.js'))
    .catch(() => {});