// Keep the address shareable without reloading the catalog on every switch.
export function initCatalog() {
  const tabs = document.querySelector('[data-catalog]');
  if (!tabs || tabs.dataset.ready) return;
  tabs.dataset.ready = 'true';
  const projects = document.getElementById('catalog-projects');
  const library = document.getElementById('catalog-library');
  async function select(showLibrary) {
    projects.hidden = showLibrary;
    library.hidden = !showLibrary;
    for (const button of tabs.querySelectorAll('button')) {
      const selected = button.getAttribute('aria-controls') === (showLibrary ? library.id : projects.id);
      button.setAttribute('aria-pressed', String(selected));
      button.classList.toggle('active', selected);
    }
    if (!showLibrary || library.dataset.loaded) return;
    library.dataset.loaded = 'true';
    try {
      const { loadLibrary } = await import('./library.js');
      if (library.isConnected) await loadLibrary();
    } catch (error) {
      delete library.dataset.loaded;
      library.querySelector('[role=status]').textContent = 'Não foi possível carregar as fichas. Tente novamente.';
      console.warn(error);
    }
  }
  tabs.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    const showLibrary = button.getAttribute('aria-controls') === library.id;
    const url = new URL(location.href);
    if (showLibrary) url.searchParams.set('aba', 'biblioteca');
    else url.searchParams.delete('aba');
    history.replaceState(history.state, '', url);
    select(showLibrary);
  });
  select(new URLSearchParams(location.search).get('aba') === 'biblioteca');
}

initCatalog();
