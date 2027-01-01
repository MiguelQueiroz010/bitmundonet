import { readerMarkup } from './home_content.js';

// Inactive posts stay in inert templates so only the current post loads its media.
class HomePublications extends HTMLElement {
  connectedCallback() {
    this.drafts = new Map();
    this.onpointerdown = this.oninput = () => { this.interacted = true; };
    this.onchange = event => {
      if (event.target === this.picker) this.show(this.picker.selectedIndex);
    };
    this.onclick = event => {
      const step = event.target.closest('[data-step]');
      if (step) this.show(this.index + Number(step.dataset.step), true);
      if (event.target.closest('[data-comments-jump]')) {
        this.querySelector('.reader-discussion h3').focus();
        this.querySelector('.reader-discussion').scrollIntoView({block: 'start'});
      }
    };
    this.start();
  }

  disconnectedCallback() {
    this.stopDiscussion?.();
  }

  start() {
    this.picker = this.querySelector('select');
    this.slotElement = this.querySelector('[data-current]');
    if (!this.slotElement) return;
    this.index = this.picker.selectedIndex = 0;
    this.articles = [this.slotElement.firstElementChild.cloneNode(true),
      ...Array.from(this.querySelectorAll(':scope > template'), t => t.content.firstElementChild)];
    this.connectDiscussion();
  }

  refresh(posts) {
    if (!this.isConnected || this.interacted || this.matches(':focus-within')) return;
    const next = document.createElement('template');
    next.innerHTML = readerMarkup(posts);
    const first = next.content.querySelector('[data-current] article');
    if (first && first.isEqualNode(this.articles?.[0])) {
      this.picker.replaceChildren(...next.content.querySelector('select').children);
      this.picker.selectedIndex = 0;
      this.articles = [first, ...Array.from(next.content.querySelectorAll('template'), t => t.content.firstElementChild)];
      this.updateControls();
      return;
    }
    this.stopDiscussion?.();
    this.replaceChildren(next.content);
    this.start();
  }

  show(index, focusTitle = false) {
    if (!this.articles[index] || index === this.index) return;
    this.interacted = true;
    const oldId = this.articles[this.index].dataset.articleId;
    this.drafts.set(oldId, this.slotElement.querySelector('#reader-form textarea').value);
    this.stopDiscussion?.();
    this.index = this.picker.selectedIndex = index;
    const article = this.articles[index].cloneNode(true);
    this.slotElement.replaceChildren(article);
    article.querySelector('#reader-form textarea').value = this.drafts.get(article.dataset.articleId) || '';
    this.updateControls();
    this.connectDiscussion();
    if (focusTitle) article.querySelector('.article-title').focus({preventScroll: true});
    this.scrollIntoView({block: 'start'});
  }

  updateControls() {
    const index = this.index;
    for (const btn of this.querySelectorAll('[data-step]')) {
      btn.disabled = !this.articles[index + Number(btn.dataset.step)];
    }
    for (const el of this.querySelectorAll('[data-position]')) {
      el.textContent = (index + 1) + ' de ' + this.articles.length;
    }
  }

  connectDiscussion() {
    const article = this.slotElement.firstElementChild;
    const id = article.dataset.articleId;
    const cleanups = [];
    let disposed = false;
    this.stopDiscussion = () => {
      disposed = true;
      delete window['showAll_reader-comments'];
      cleanups.splice(0).forEach(fn => fn());
    };
    const track = cleanup => {
      if (!cleanup) return;
      if (disposed) cleanup();
      else cleanups.push(cleanup);
    };
    import('./comments_loader.js').then(async ({initComments}) => {
      if (disposed) return;
      track(await initComments(id, 'reader-comments', 'reader-form'));
      if (!disposed) article.querySelector('.comment-form-box').hidden = false;
    }).catch(() => {
      if (!disposed) article.querySelector('#reader-comments').textContent = 'Comentários indisponíveis no momento.';
    });
    import('./reactions_manager.js').then(async ({initReactions}) => {
      if (!disposed) track(await initReactions(id, 'reader-reactions'));
    }).catch(error => console.warn('Reações indisponíveis', error));
  }
}

customElements.define('home-publications', HomePublications);
