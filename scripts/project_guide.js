// Static game pages work independently of Firebase authentication.
const tabs = document.querySelector('.project-tabs');
const guide = document.getElementById('game-guide');
const details = document.getElementById('project-details');

function selectGuide(open, part) {
  guide.hidden = !open;
  details.hidden = open;
  for (const button of tabs.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', button.getAttribute('aria-controls') === (open ? guide.id : details.id));
  }
  if (!open) return;
  const buttons = [...guide.querySelectorAll('[data-part]')];
  const selected = buttons.find(button => button.dataset.part === part) || buttons[0];
  for (const button of buttons) button.setAttribute('aria-pressed', button === selected);
  for (const pane of guide.querySelectorAll('[data-content]')) pane.hidden = pane.dataset.content !== selected.dataset.part;
}

function fromAddress() {
  const [tab, part] = location.hash.slice(1).split('/');
  selectGuide(tab === 'guia', part);
  if (tab === 'guia') tabs.scrollIntoView({block: 'start'});
}

if (tabs && guide && details) {
  document.querySelector('.guide-shortcut')?.addEventListener('click', event => {
    event.preventDefault();
    event.stopPropagation();
    history.replaceState(history.state, '', '#guia');
    fromAddress();
    tabs.querySelector('[aria-pressed="true"]').focus({preventScroll: true});
  });
  tabs.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    const open = button.getAttribute('aria-controls') === guide.id;
    selectGuide(open, guide.querySelector('[aria-pressed="true"]')?.dataset.part);
    history.replaceState(history.state, '', open ? '#guia' : location.pathname + location.search);
  });
  guide.addEventListener('click', event => {
    const part = event.target.closest('[data-part]')?.dataset.part;
    if (!part) return;
    selectGuide(true, part);
    history.replaceState(history.state, '', '#guia/' + part);
  });
  window.addEventListener('hashchange', fromAddress);
  fromAddress();
}
