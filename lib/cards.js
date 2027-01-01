// The list of cards on the display, saved in cards.json. Order and size are the
// whole layout; the browser works out the pages. Card types live only in
// public/cards.js, so the server checks the shape of a card, not its type.
const fs = require('fs');

const SIZES = ['small', 'wide', 'large', 'full'];
const MAX_CARDS = 40;

function invalid(message) {
  return Object.assign(new Error(message), { status: 400, expose: true });
}

function validate(list) {
  if (!Array.isArray(list) || list.length > MAX_CARDS) throw invalid(`Expected a list of up to ${MAX_CARDS} cards`);
  const ids = new Set();
  return list.map((card) => {
    const { id, type, size, title = '', options = {} } = card || {};
    if (!/^[\w-]{1,40}$/.test(id) || ids.has(id)) throw invalid('Every card needs its own id');
    if (!/^[a-z]{1,20}$/.test(type)) throw invalid('Invalid card type');
    if (!SIZES.includes(size)) throw invalid(`Card size must be one of: ${SIZES.join(', ')}`);
    if (typeof title !== 'string' || title.length > 60) throw invalid('Card titles can be up to 60 characters');
    if (!options || typeof options !== 'object' || Array.isArray(options)) throw invalid('Card options must be an object');
    if (JSON.stringify(options).length > 4000) throw invalid('Card options are too long');
    ids.add(id);
    return { id, type, size, title, options };
  });
}

// Only suggests cards that have something to show.
function defaultCards({ ha, health, summary, spotify }) {
  return [
    ['weather', 'wide'],
    ha && ['home', 'large'],
    ['agenda', ha ? 'wide' : 'large'],
    !ha && ['clock', 'wide'],
    ['forecast', 'wide'],
    ['timer', 'large'],
    health && ['health', 'wide'],
    summary && ['summary', 'full'],
    spotify && ['music', 'wide'],
  ].filter(Boolean).map(([type, size]) => ({ id: type, type, size, title: '', options: {} }));
}

// Without a file the list lives in memory only (used by test-server.js).
function createCardStore({ file, defaults }) {
  let cards = null;
  if (file && fs.existsSync(file)) {
    try {
      cards = validate(JSON.parse(fs.readFileSync(file, 'utf8')));
    } catch (error) {
      console.error(`Ignoring ${file}, kept as ${file}.bad: ${error.message}`);
      fs.copyFileSync(file, `${file}.bad`);
    }
  }

  return {
    get: () => cards || defaults,
    set(list) {
      const next = validate(list);
      if (file) {
        try {
          fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(next, null, 2)}\n`);
          fs.renameSync(`${file}.tmp`, file);
        } catch (error) {
          console.error('Could not save cards:', error.message);
          throw Object.assign(new Error('Could not save cards.json'), { status: 500, expose: true });
        }
      }
      cards = next;
    },
  };
}

module.exports = { createCardStore, defaultCards };
