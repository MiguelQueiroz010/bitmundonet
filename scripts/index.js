import './home_publications.js';
import { highlights, progressPanel } from './home_content.js';
import { mountHighlights } from './home_gallery.js';
import { dbPromise } from './db-context.js';
import { collection, query, where, getDocs, limit } from "https://www.gstatic.com/firebasejs/9.17.1/firebase-firestore.js";
import { parseArticleTags, renderTopics } from "./utils.js";
import { initPollSection } from "./poll_widget.js";

export async function loadArticlesFromFirestore() {
  const reader = document.querySelector('home-publications');
  if (!reader) return;
  try {
    const db = await dbPromise;
    const snapshot = await getDocs(query(collection(db, 'articles'), where('selected', '==', true)));
    if (!reader.isConnected) return;
    const posts = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id }))
      .filter(post => post.id !== 'site_config_main' && post.title?.trim())
      .map(post => {
        const date = post.sortDate || post.date?.toDate?.() || post.date || '';
        const iso = date instanceof Date ? date.toISOString() :
          String(date).replace(/^(\d{2})\/(\d{2})\/(\d{4})$/, '$3-$2-$1');
        return {
          ...post, _published: iso.slice(0,10),
          _contentHtml: post.topics?.length ? renderTopics(post.topics) : parseArticleTags(post.content || '')
        };
      }).sort((a,b) => b._published.localeCompare(a._published));
    reader.refresh(posts);
  } catch (error) {
    console.warn('Mantendo as publicações da versão estática.', error);
  }
}

async function updateDiscordBanner(code, cardId) {
  try {
    const response = await fetch(`https://discord.com/api/v9/invites/${code}`);
    if (!response.ok) return;
    const data = await response.json();
    const guild = data.guild;
    if (guild) {
      setTimeout(() => {
        const card = document.getElementById(cardId);
        if (card) {
          const nameElem = card.querySelector('.discord-server-name');
          if (nameElem && guild.name) nameElem.textContent = guild.name;
          if (guild.icon) {
            const iconUrl = `https://cdn.discordapp.com/icons/${guild.id}/${guild.icon}.png?size=128`;
            const iconWrapper = card.querySelector('.discord-icon-wrapper');
            if (iconWrapper) {
              iconWrapper.innerHTML = `<img src="${iconUrl}" alt="${guild.name}" style="width: 100%; height: 100%; object-fit: cover;">`;
              iconWrapper.style.padding = '0';
            }
          }
          if (guild.banner) {
            const bannerUrl = `https://cdn.discordapp.com/banners/${guild.id}/${guild.banner}.jpg?size=1024`;
            const bg = card.querySelector('.discord-banner-bg');
            if (bg) {
              bg.style.backgroundImage = `url('${bannerUrl}')`;
              bg.style.opacity = '0.4';
              card.style.border = '1px solid rgba(88, 101, 242, 0.6)';
            }
          }
        }
      }, 100);
    }
  } catch (error) { console.error("Discord API Error:", error); }
}

// Expose for utils.js
window.updateDiscordBanner = updateDiscordBanner;

// Load Recent Projects for Gallery
export async function loadRecentGallery() {
  const container = document.querySelector('[data-highlights]');
  if (!container) return;
  if (!container.querySelector(".feature-controls")) mountHighlights();
  try {
    const db = await dbPromise;
    const snapshot = await getDocs(query(collection(db, 'projects'), limit(20)));
    if (!container.isConnected || snapshot.empty || container.matches(':focus-within')) return;
    const projects = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id }));
    container.innerHTML = highlights(projects);
    const panel = document.querySelector('[data-featured-progress]');
    if (panel) panel.innerHTML = progressPanel(projects);
    mountHighlights();
  } catch (error) {
    console.warn('Mantendo destaques estáticos:', error);
  }
}

// Global Site Config Loader
async function loadSiteConfig() {
  const defaultUrl = "https://w.soundcloud.com/player/?url=https%3A//api.soundcloud.com/playlists/soundcloud%253Aplaylists%253A2097610755&color=%23ff5500&auto_play=true&hide_related=false&show_comments=true&show_user=true&show_reposts=false&show_teaser=true&visual=true";
  let finalUrl = defaultUrl;

  try {
    const db = await dbPromise;
    const { doc, getDoc } = await import("https://www.gstatic.com/firebasejs/9.17.1/firebase-firestore.js");
    const docRef = doc(db, "articles", "site_config_main");
    const docSnap = await getDoc(docRef);
    if (docSnap.exists()) {
      const data = docSnap.data();
      if (data.soundcloud_url) {
        finalUrl = data.soundcloud_url.trim();
        const srcMatch = finalUrl.match(/src=["'](.*?)["']/);
        if (srcMatch && srcMatch[1]) finalUrl = srcMatch[1];
        if (!finalUrl.includes('w.soundcloud.com/player')) {
          const encodedUrl = encodeURIComponent(finalUrl);
          finalUrl = `https://w.soundcloud.com/player/?url=${encodedUrl}&color=%23ff5500&auto_play=true&hide_related=false&show_comments=true&show_user=true&show_reposts=false&show_teaser=true&visual=true`;
        }
      }
    }
  } catch (e) {
    console.warn("Erro ao carregar configurações do site:", e);
  }

  const radioDiv = document.getElementById("radio");
  if (radioDiv) {
    radioDiv.innerHTML = `<iframe id="sc-widget" width="100%" height="300" scrolling="no" frameborder="no" allow="autoplay" src="${finalUrl}"></iframe>`;

    // Carrega a API do SoundCloud para controlar o volume
    const setupVolume = () => {
      const widget = SC.Widget('sc-widget');
      widget.bind(SC.Widget.Events.READY, () => {
        widget.setVolume(8); // Volume de 0 a 100. 15 é um volume ambiente gostoso.
      });
    };

    if (!window.SC) {
      const script = document.createElement('script');
      script.src = "https://w.soundcloud.com/player/api.js";
      script.onload = setupVolume;
      document.body.appendChild(script);
    } else {
      setupVolume();
    }
  }
}

// Export & expose initIndexPage for AJAX routing
export function initIndexPage() {
  const container = document.querySelector('[data-highlights]');
  if (!container || container.dataset.initialized) return;
  container.dataset.initialized = 'true';
  loadArticlesFromFirestore();
  loadRecentGallery();
  loadSiteConfig();
  initPollSection();
}
window.initIndexPage = initIndexPage;

initIndexPage();
