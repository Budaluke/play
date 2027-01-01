// The bar along the top of every page: the tools, Setup, and Help.
//
// A page has an empty <header id="top" data-here="..."> for it, naming the
// link to mark as current, and a <template id="help"> with its help card.

const TOOLS = [['index.html', 'Note Highway'], ['chop-shop.html', 'Chop Shop'], ['pads.html', 'Beat Pads']];
const PICTURE = 'bass-game.nudge';

const top = document.getElementById('top');
top.innerHTML = `
  <strong>Woodshed</strong>
  <nav aria-label="Tools">${TOOLS.map(([href, name]) => `<a href="${href}">${name}</a>`).join('')}</nav>
  <div><button id="open-setup" type="button">Setup</button><button id="open-help" type="button" aria-label="Help">?</button></div>`;
top.querySelector(`[href="${top.dataset.here}"]`)?.setAttribute('aria-current', 'page');
if (top.dataset.here === 'setup') document.getElementById('open-setup').setAttribute('aria-current', 'page');

// A card over the page. It closes with its button, Escape, a click beside it,
// or any link in it.
function card(kind, label) {
  const dialog = document.createElement('dialog');
  dialog.className = `sheet ${kind}`;
  dialog.setAttribute('aria-label', label);
  dialog.innerHTML = '<div><button class="close" type="button" aria-label="Close">&times;</button></div>';
  dialog.onclick = (event) => { if (event.target === dialog || event.target.closest('.close, a')) dialog.close(); };
  document.body.append(dialog);
  return dialog;
}

const help = card('help', 'Help');
help.firstElementChild.append(document.getElementById('help').content.cloneNode(true));
document.getElementById('open-help').onclick = () => help.showModal();

const setup = card('setup', 'Setup');
setup.firstElementChild.insertAdjacentHTML('beforeend', `
  <h2>Setup</h2>
  <h3>Timing</h3>
  <p>Matches the notes and the scoring to your speakers or headphones, your screen, and your bass. Do it again when you change any of them.</p>
  <p><a class="button primary" href="index.html#timing">Timing setup</a> <span id="timing-state"></span></p>
  <h3>Picture</h3>
  <p>Do the notes still look early or late? Move them here<span class="for-keys">, or press the left and right arrow keys while a song plays</span>.</p>
  <label><input id="nudge" type="range" min="-300" max="300" step="10" aria-label="Picture"> <span id="nudge-text"></span></label>
  <h3>Sound check</h3>
  <p>Names each note you play, to see that the browser hears your bass.</p>
  <p><a class="button" href="sound-check.html">Sound check</a></p>
  <h3>Latency check</h3>
  <p>Shows how long a pluck takes to reach the screen, and measures the delay of your speakers and input.</p>
  <p><a class="button" href="latency.html">Latency check</a></p>`);
document.getElementById('open-setup').onclick = () => {
  document.getElementById('timing-state').textContent = localStorage.getItem('bass-game.timing') ? 'Done.' : 'Not done yet.';
  setup.showModal();
};

// While a card is open, its keys are its own: Space must not start the beat
// behind it. The browser still does what it always does with them.
for (const type of ['keydown', 'keyup']) {
  addEventListener(type, (event) => { if (document.querySelector('dialog[open]')) event.stopPropagation(); }, { capture: true });
}

// The player's own adjustment to when notes are drawn, in ms. Later is more.
const slider = document.getElementById('nudge');
export const picture = () => Number(slider.value);
export const pictureText = () => (picture() === 0 ? 'as measured' : `${Math.abs(picture())} ms ${picture() > 0 ? 'later' : 'earlier'}`);
export function setPicture(ms) {
  slider.value = ms;                   // The slider keeps it in range.
  localStorage.setItem(PICTURE, slider.value);
  document.getElementById('nudge-text').textContent = pictureText();
}
slider.oninput = () => setPicture(slider.value);
setPicture(localStorage.getItem(PICTURE) ?? 0);
