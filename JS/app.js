/* ---- store.js ---- */
/* Cramsly: data layer. Decks and cards live in localStorage for now.
   Everything that touches storage goes through this file, so swapping in
   a real backend later (Supabase, Firebase) only means changing load/save. */
(function (C) {
  'use strict';

  const KEY = 'cramsly.v1';

  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (v, fallback) => (v !== null && v !== '' && Number.isFinite(+v)) ? +v : fallback;

  function startOfDay(t) {
    const d = new Date(t);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }

  function shuffle(list) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function load() {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY));
      if (saved && Array.isArray(saved.decks)) return saved;
    } catch (e) { /* first visit or unreadable data */ }
    return { decks: [] };
  }

  const db = load();

  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(db));
      return true;
    } catch (e) {
      if (C.toast) C.toast('Could not save. Browser storage is full or blocked.');
      return false;
    }
  }

  const makeCard = (t, d) => ({
    id: uid(), t: String(t).trim(), d: String(d).trim(),
    ease: 2.5, int: 0, reps: 0, lapses: 0, due: Date.now()
  });

  const makeDeck = (name, pairs) => ({
    id: uid(),
    name: String(name).trim().slice(0, 80) || 'Untitled deck',
    created: Date.now(),
    cards: (pairs || []).map(p => makeCard(p[0], p[1]))
  });

  /* Clean a deck that came from outside (backup file or shared link). */
  function sanitizeDeck(x) {
    const cards = Array.isArray(x && x.cards) ? x.cards.slice(0, 5000) : [];
    return {
      id: uid(),
      name: String((x && x.name) || 'Untitled deck').slice(0, 80),
      created: Date.now(),
      cards: cards.map(c => Object.assign(
        makeCard(String((c && c.t) == null ? '' : c.t).slice(0, 2000), String((c && c.d) == null ? '' : c.d).slice(0, 4000)),
        {
          ease: Math.min(4, Math.max(1.3, num(c && c.ease, 2.5))),
          int: Math.max(0, num(c && c.int, 0)),
          reps: Math.max(0, num(c && c.reps, 0)),
          lapses: Math.max(0, num(c && c.lapses, 0)),
          due: num(c && c.due, Date.now())
        }
      )).filter(c => c.t && c.d)
    };
  }

  /* "term, definition" lines. Tab first (spreadsheet / Quizlet export), then ; then , */
  function parseBulk(text) {
    return String(text).split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(line => {
      for (const sep of ['\t', ';', ',']) {
        const i = line.indexOf(sep);
        if (i > 0) {
          const t = line.slice(0, i).trim();
          const d = line.slice(i + 1).trim();
          if (t && d) return [t, d];
        }
      }
      return null;
    }).filter(Boolean);
  }

  const SAMPLE = [
    ['Mitochondria', 'The organelle that produces most of the cell\'s ATP'],
    ['Photosynthesis', 'How plants turn light, water and carbon dioxide into glucose and oxygen'],
    ['Osmosis', 'Movement of water across a membrane toward the side with more dissolved solute'],
    ['Ribosome', 'The organelle where proteins are assembled'],
    ['DNA', 'The molecule that carries an organism\'s genetic instructions'],
    ['Enzyme', 'A protein that speeds up a chemical reaction']
  ];

  Object.assign(C, {
    uid, esc, num, shuffle, startOfDay, db, save, makeCard, makeDeck, sanitizeDeck, parseBulk, SAMPLE,
    deck: id => db.decks.find(d => d.id === id),
    isDue: c => c.due <= Date.now(),
    isNew: c => c.reps === 0 && c.lapses === 0,
    dueCount: d => d.cards.filter(c => c.due <= Date.now()).length
  });
})(window.Cramsly = window.Cramsly || {});

/* ---- srs.js ---- */
/* Cramsly: study logic. Spaced repetition scheduling and quiz building.
   No AI here: the quiz uses other cards' definitions as the wrong answers. */
(function (C) {
  'use strict';

  const DAY = 864e5;

  /* Rating: 0 = Again, 1 = Good, 2 = Easy.
     Returns the card's new schedule without changing the card (so the study
     screen can preview "Good: 3d" before the person picks). */
  function schedule(card, rating) {
    let { ease, int, reps, lapses } = card;
    let due;
    if (rating === 0) {
      reps = 0;
      int = 0;
      lapses += 1;
      ease = Math.max(1.3, ease - 0.2);
      due = Date.now();
    } else {
      reps += 1;
      if (rating === 1) {
        int = reps === 1 ? 1 : reps === 2 ? 3 : Math.round(int * ease);
      } else {
        int = reps === 1 ? 3 : reps === 2 ? 6 : Math.round(int * ease * 1.3);
        ease += 0.15;
      }
      int = Math.max(1, int, card.int + 1);
      due = C.startOfDay(Date.now()) + int * DAY;
    }
    return { ease, int, reps, lapses, due };
  }

  function fmtDays(n) {
    if (n < 14) return n + 'd';
    if (n < 60) return Math.round(n / 7) + 'w';
    return Math.round(n / 30) + 'mo';
  }

  function daysUntil(card) {
    return Math.max(1, Math.round((card.due - C.startOfDay(Date.now())) / DAY));
  }

  function quizItem(card, deck) {
    const seen = new Set([card.d.toLowerCase()]);
    const wrong = [];
    for (const other of C.shuffle(deck.cards)) {
      const key = other.d.toLowerCase();
      if (other.id !== card.id && !seen.has(key)) {
        seen.add(key);
        wrong.push(other.d);
        if (wrong.length === 3) break;
      }
    }
    return { cardId: card.id, q: card.t, a: card.d, opts: C.shuffle([card.d].concat(wrong)) };
  }

  function newQuiz(deck, cards) {
    return {
      deckId: deck.id,
      items: C.shuffle(cards).slice(0, 20).map(c => quizItem(c, deck)),
      i: 0, score: 0, missed: [], picked: null
    };
  }

  Object.assign(C, { DAY, schedule, fmtDays, daysUntil, newQuiz });
})(window.Cramsly);

/* ---- share.js ---- */
/* Cramsly: sharing and backups.
   A shared deck is packed into the link itself (compressed, then base64url),
   so sharing needs no server and costs nothing. */
(function (C) {
  'use strict';

  const MAX_CARDS = 2000;

  function toB64u(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function fromB64u(text) {
    let s = text.replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    const bin = atob(s);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function pipe(bytes, stream) {
    const piped = new Blob([bytes]).stream().pipeThrough(stream);
    return new Uint8Array(await new Response(piped).arrayBuffer());
  }

  /* "z" prefix = compressed, "r" prefix = raw (browsers without CompressionStream). */
  async function encodeDeck(deck) {
    const json = JSON.stringify({ v: 1, n: deck.name, c: deck.cards.map(c => [c.t, c.d]) });
    const bytes = new TextEncoder().encode(json);
    if (typeof CompressionStream !== 'undefined') {
      return 'z' + toB64u(await pipe(bytes, new CompressionStream('deflate-raw')));
    }
    return 'r' + toB64u(bytes);
  }

  async function decodeDeck(payload) {
    const kind = payload[0];
    let bytes = fromB64u(payload.slice(1));
    if (kind === 'z') bytes = await pipe(bytes, new DecompressionStream('deflate-raw'));
    else if (kind !== 'r') throw new Error('Unknown link format');

    const data = JSON.parse(new TextDecoder().decode(bytes));
    if (!data || data.v !== 1 || !Array.isArray(data.c)) throw new Error('Not a Cramsly deck');

    const cards = data.c.slice(0, MAX_CARDS)
      .filter(p => Array.isArray(p) && typeof p[0] === 'string' && typeof p[1] === 'string')
      .map(p => [p[0].slice(0, 2000), p[1].slice(0, 4000)]);
    if (!cards.length) throw new Error('Empty deck');
    return { name: String(data.n || 'Shared deck').slice(0, 80), cards };
  }

  function exportBackup() {
    const blob = new Blob([JSON.stringify(C.db)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'cramsly-backup.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function importBackup(file) {
    const data = JSON.parse(await file.text());
    if (!data || !Array.isArray(data.decks)) throw new Error('Not a Cramsly backup');
    const decks = data.decks.slice(0, 500).map(C.sanitizeDeck);
    C.db.decks.push(...decks);
    C.save();
    return decks.length;
  }

  Object.assign(C, { encodeDeck, decodeDeck, exportBackup, importBackup });
})(window.Cramsly);

/* ---- views.js ---- */
/* Cramsly: screens. Each function returns an HTML string; app.js puts it on the page.
   Anything a person typed goes through esc() before it reaches the markup. */
(function (C) {
  'use strict';

  const { esc, dueCount, isDue, isNew, fmtDays, daysUntil, schedule } = C;
  const getDeck = C.deck;

  const ICONS = {
    back: '<path d="M15 18l-6-6 6-6"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16v4z"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    share: '<path d="M12 3v12M7 8l5-5 5 5M5 14v6h14v-6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>'
  };
  const icon = (name, size) => `<svg width="${size || 18}" height="${size || 18}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const textSize = s => (s.length > 220 ? 'xs' : s.length > 110 ? 'sm' : '');

  /* ---------- shell ---------- */

  function shell(inner, page) {
    const focused = page === 'study' || page === 'quiz';
    const newBtn = page === 'home' && C.db.decks.length
      ? `<button class="btn primary" data-act="newDeck">${icon('plus')} New deck</button>` : '';
    const foot = focused ? '' : `
      <footer class="foot">
        <p>Your decks are saved in this browser. Save a backup so you can move them to another device.</p>
        <div class="actions">
          <button class="btn sm" data-act="exportBackup">Save backup</button>
          <button class="btn sm" data-act="importBackup">Restore backup</button>
        </div>
      </footer>`;
    return `
      <header class="top"><a class="logo" href="#/" aria-label="Cramsly home">Cramsly</a>${newBtn}</header>
      <main>${inner}</main>${foot}`;
  }

  function notFound() {
    return `
      <div class="empty">
        <h1>We can't find that deck</h1>
        <p class="muted">It may have been deleted, or it was saved in a different browser.</p>
        <div class="actions"><a class="btn primary" href="#/">Go to your decks</a></div>
      </div>`;
  }

  /* ---------- home ---------- */

  function home() {
    const decks = C.db.decks;
    const total = decks.reduce((n, d) => n + dueCount(d), 0);
    const best = decks.slice().sort((a, b) => dueCount(b) - dueCount(a))[0];
    const today = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });

    let hero;
    if (!decks.length) {
      hero = `
        <section class="today icard">
          <div class="icard-head"><span>Welcome</span></div>
          <div class="today-body">
            <h1>Make a deck, then study it in short rounds</h1>
            <p class="lead">Add your terms and definitions. Cramsly brings each card back right before you would forget it.</p>
            <div class="actions">
              <button class="btn primary" data-act="newDeck">${icon('plus')} New deck</button>
              <button class="btn" data-act="sample">Try a sample deck</button>
            </div>
          </div>
        </section>`;
    } else if (total > 0) {
      hero = `
        <section class="today icard">
          <div class="icard-head"><span>Today</span><span>${esc(today)}</span></div>
          <div class="today-body">
            <p class="big"><span class="mark">${total}</span> ${total === 1 ? 'card is' : 'cards are'} due for review</p>
            <div class="actions"><a class="btn primary" href="#/study/${best.id}">Study ${esc(best.name)}</a></div>
          </div>
        </section>`;
    } else {
      hero = `
        <section class="today icard">
          <div class="icard-head"><span>Today</span><span>${esc(today)}</span></div>
          <div class="today-body">
            <p class="big">You're caught up</p>
            <p class="lead">Nothing is due. Add more cards, or open a deck to review it early.</p>
          </div>
        </section>`;
    }

    const tiles = decks.map(d => {
      const due = dueCount(d);
      return `
        <a class="tile" href="#/deck/${d.id}">
          <span class="tile-name">${esc(d.name)}</span>
          <span class="tile-meta"><span class="muted">${plural(d.cards.length, 'card')}</span>${due ? `<span class="chip due">${due} due</span>` : ''}</span>
        </a>`;
    }).join('');

    return `
      ${hero}
      ${decks.length ? `<h2 class="section">Your decks</h2><div class="grid">${tiles}</div>` : ''}`;
  }

  /* ---------- deck ---------- */

  function cardStatus(c) {
    if (isNew(c)) return '<span class="chip">New</span>';
    if (isDue(c)) return '<span class="chip due">Due</span>';
    return `<span class="chip">in ${fmtDays(daysUntil(c))}</span>`;
  }

  function deck(id) {
    const d = getDeck(id);
    if (!d) return notFound();
    const editing = C.state.editing;
    const due = dueCount(d);
    const n = d.cards.length;

    const studyBtn = !n ? '' : due
      ? `<a class="btn primary" href="#/study/${d.id}">Study ${plural(due, 'due card')}</a>`
      : `<a class="btn primary" href="#/study/${d.id}/all">Review all ${n} cards</a>`;
    const quizBtn = n >= 4
      ? `<a class="btn" href="#/quiz/${d.id}">Take quiz</a>`
      : `<button class="btn" disabled title="Add at least 4 cards to take a quiz">Take quiz (need ${4 - n} more)</button>`;

    const filterTerm = (C.state.cardFilter || '').toLowerCase();
    const filteredCards = filterTerm ? d.cards.filter(c => c.t.toLowerCase().includes(filterTerm) || c.d.toLowerCase().includes(filterTerm)) : d.cards;
    const rows = filteredCards.map(c => {
      if (editing === c.id) {
        return `
          <form class="crow editing" data-form="editCard" data-deck="${d.id}" data-id="${c.id}">
            <textarea name="t" rows="2" aria-label="Term" required>${esc(c.t)}</textarea>
            <textarea name="d" rows="2" aria-label="Definition" required>${esc(c.d)}</textarea>
            <div class="row-actions">
              <button class="btn primary sm" type="submit">Save</button>
              <button class="btn sm" type="button" data-act="cancelEdit">Cancel</button>
            </div>
          </form>`;
      }
      return `
        <div class="crow">
          <div class="ct">${esc(c.t)}</div>
          <div class="cd">${esc(c.d)}</div>
          <div class="row-actions">
            ${cardStatus(c)}
            <button class="icon-btn" data-act="editCard" data-id="${c.id}" aria-label="Edit card">${icon('edit')}</button>
            <button class="icon-btn" data-act="delCard" data-deck="${d.id}" data-id="${c.id}" aria-label="Delete card">${icon('trash')}</button>
          </div>
        </div>`;
    }).join('');

    return `
      <a class="back" href="#/">${icon('back')} All decks</a>
      <div class="deckhead">
        <div>
          <h1>${esc(d.name)}</h1>
          <p class="muted">${plural(n, 'card')}${n ? `, ${due} due` : ''}</p>
        </div>
        <button class="btn sm" data-act="renameDeck" data-deck="${d.id}">${icon('edit', 16)} Rename</button>
      </div>
      <div class="actions">
        ${studyBtn}${quizBtn}
        <button class="btn" data-act="share" data-deck="${d.id}">${icon('share')} Share link</button>
      </div>
      ${n && n < 4 ? '<p class="muted hint">Quizzes unlock at 4 cards.</p>' : ''}

      <form class="panel" data-form="addCard" data-deck="${d.id}">
        <h2>Add a card</h2>
        <div class="two">
          <label class="field"><span>Term</span><input name="t" autocomplete="off" required></label>
          <label class="field"><span>Definition</span><textarea name="d" rows="2" required></textarea></label>
        </div>
        <div class="actions">
          <button class="btn primary" type="submit">${icon('plus')} Add card</button>
          <span class="muted hint">Tab moves to the definition. Enter adds the card.</span>
        </div>
      </form>

      <details class="panel">
        <summary>Import many cards at once</summary>
        <form data-form="bulk" data-deck="${d.id}">
          <p class="muted">One card per line. Put a tab, semicolon or comma between the term and the definition. Pasting from a spreadsheet or a Quizlet export works.</p>
          <textarea name="text" rows="6" placeholder="Mitochondria, Produces most of the cell's ATP" required></textarea>
          <div class="actions"><button class="btn" type="submit">Import cards</button></div>
        </form>
      </details>

      ${n > 5 ? `<div class="search-bar"><input type="text" id="cardSearch" placeholder="Search cards..." autocomplete="off" value="${esc(C.state.cardFilter || '')}"></div>` : ''}
      ${n ? `<div class="clist">${rows}</div>` : '<p class="muted empty-note">No cards yet. Add your first one above.</p>'}

      <div class="danger"><button class="btn sm danger-btn" data-act="delDeck" data-deck="${d.id}">${icon('trash', 16)} Delete deck</button></div>`;
  }

  /* ---------- study ---------- */

  function study(id, all) {
    const d = getDeck(id);
    if (!d) return notFound();

    let S = C.state.study;
    if (!S || S.deckId !== id || S.all !== !!all) {
      const cards = d.cards.filter(c => all || isDue(c));
      S = C.state.study = {
        deckId: id, all: !!all,
        queue: C.shuffle(cards.map(c => c.id)),
        total: cards.length, done: 0, again: 0, reverse: false
      };
    }
    const back = `<a class="back" href="#/deck/${id}">${icon('back')} ${esc(d.name)}</a>`;

    if (!S.total) {
      return `
        ${back}
        <div class="empty">
          <h1>Nothing is due in this deck</h1>
          <p class="muted">You've reviewed everything scheduled for today.</p>
          <div class="actions">${d.cards.length
            ? `<a class="btn primary" href="#/study/${id}/all">Review all ${d.cards.length} cards</a>`
            : `<a class="btn primary" href="#/deck/${id}">Add cards</a>`}</div>
        </div>`;
    }

    if (!S.queue.length) {
      const accuracy = S.total ? Math.round((S.total - S.again) / S.total * 100) : 100;
      const emoji = accuracy === 100 ? 'Perfect score!' : accuracy >= 80 ? 'Great work!' : accuracy >= 50 ? 'Keep it up!' : 'Practice makes perfect!';
      return `
        ${back}
        <div class="empty">
          <h1>Session complete</h1>
          <p class="lead">${emoji}</p>
          <div class="stats-row">
            <div class="stat"><span class="stat-num">${S.total}</span><span class="stat-label">Cards reviewed</span></div>
            <div class="stat"><span class="stat-num">${S.total - S.again}</span><span class="stat-label">Got it</span></div>
            <div class="stat"><span class="stat-num">${S.again}</span><span class="stat-label">Needed retry</span></div>
            <div class="stat"><span class="stat-num">${accuracy}%</span><span class="stat-label">Accuracy</span></div>
          </div>
          <div class="actions">
            <a class="btn primary" href="#/deck/${id}">Back to deck</a>
            ${d.cards.length >= 4 ? `<a class="btn" href="#/quiz/${id}">Take quiz</a>` : ''}
            <a class="btn" href="#/">All decks</a>
          </div>
        </div>`;
    }

    const c = d.cards.find(x => x.id === S.queue[0]);
    const front = S.reverse ? c.d : c.t;
    const rear = S.reverse ? c.t : c.d;
    const frontLabel = S.reverse ? 'Definition' : 'Term';
    const rearLabel = S.reverse ? 'Term' : 'Definition';
    const pct = Math.round(S.done / S.total * 100);
    const eta = r => (r === 0 ? 'soon' : fmtDays(schedule(c, r).int));

    return `
      <div class="study-top">
        ${back}
        <span class="count">${S.done} of ${S.total}</span>
        <button class="btn sm ${S.reverse ? 'on' : ''}" data-act="reverse" aria-pressed="${S.reverse}" title="Show the definition side first, then reveal the term">Definition first</button>
      </div>
      <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i style="width:${pct}%"></i></div>

      <div class="scene" data-act="flip">
        <div class="card3d" id="c3d">
          <div class="face icard front">
            <div class="icard-head"><span>${frontLabel}</span></div>
            <div class="face-text ${textSize(front)}">${esc(front)}</div>
          </div>
          <div class="face icard rear">
            <div class="icard-head"><span>${rearLabel}</span><button class="edit-link" data-act="editFromStudy" data-id="${c.id}" title="Edit this card">${icon('edit', 16)} Edit</button></div>
            <div class="face-text ${textSize(rear)}">${esc(rear)}</div>
          </div>
        </div>
      </div>

      <div id="pre" class="center">
        <button class="btn primary big" data-act="flip">Show answer</button>
        <p class="muted hint">Press Space to flip.</p>
      </div>
      <div id="rate" class="rate" hidden>
        <button class="rbtn again" data-act="rate" data-r="0"><b>Again</b><small>${eta(0)}</small><kbd>1</kbd></button>
        <button class="rbtn good" data-act="rate" data-r="1"><b>Good</b><small>${eta(1)}</small><kbd>2</kbd></button>
        <button class="rbtn easy" data-act="rate" data-r="2"><b>Easy</b><small>${eta(2)}</small><kbd>3</kbd></button>
      </div>`;
  }

  /* ---------- quiz ---------- */

  function quiz(id) {
    const d = getDeck(id);
    if (!d) return notFound();
    const back = `<a class="back" href="#/deck/${id}">${icon('back')} ${esc(d.name)}</a>`;

    let Q = C.state.quiz;
    if (!Q || Q.deckId !== id) {
      if (d.cards.length < 4) {
        return `
          ${back}
          <div class="empty">
            <h1>Add a few more cards</h1>
            <p class="muted">A quiz needs at least 4 cards in the deck. This one has ${d.cards.length}.</p>
            <div class="actions"><a class="btn primary" href="#/deck/${id}">Add cards</a></div>
          </div>`;
      }
      Q = C.state.quiz = C.newQuiz(d, d.cards);
    }

    if (Q.i >= Q.items.length) {
      const missed = Q.missed.map(m => `
        <div class="crow"><div class="ct">${esc(m.q)}</div><div class="cd">${esc(m.a)}</div><div class="row-actions"><button class="icon-btn" data-act="editCard" data-id="${m.cardId}" aria-label="Edit card">${icon('edit')}</button></div></div>`).join('');
      const pctScore = Math.round(Q.score / Q.items.length * 100);
      const quizMsg = pctScore === 100 ? 'Perfect!' : pctScore >= 80 ? 'Great work!' : pctScore >= 50 ? 'Getting there!' : 'Keep practising!';
      return `
        ${back}
        <div class="empty">
          <h1>${quizMsg}</h1>
          <div class="stats-row">
            <div class="stat"><span class="stat-num">${Q.score}/${Q.items.length}</span><span class="stat-label">Correct</span></div>
            <div class="stat"><span class="stat-num">${pctScore}%</span><span class="stat-label">Score</span></div>
            <div class="stat"><span class="stat-num">${Q.missed.length}</span><span class="stat-label">Missed</span></div>
          </div>
          <div class="actions">
            ${Q.missed.length ? '<button class="btn primary" data-act="retryMissed">Retry missed cards</button>' : ''}
            <button class="btn ${Q.missed.length ? '' : 'primary'}" data-act="quizAgain">Quiz again</button>
            <a class="btn" href="#/deck/${id}">Back to deck</a>
          </div>
          ${Q.missed.length ? `<h2 class="section">Review these</h2><div class="clist">${missed}</div>` : ''}
        </div>`;
    }

    const it = Q.items[Q.i];
    const answered = Q.picked !== null;
    const pct = Math.round(Q.i / Q.items.length * 100);
    const opts = it.opts.map((o, j) => {
      let cls = '';
      if (answered) cls = o === it.a ? 'right' : j === Q.picked ? 'wrong' : '';
      return `<button class="opt ${cls}" data-act="pick" data-i="${j}" ${answered ? 'disabled' : ''}><kbd>${j + 1}</kbd><span>${esc(o)}</span></button>`;
    }).join('');
    const last = Q.i === Q.items.length - 1;

    return `
      <div class="study-top">${back}<span class="count">Question ${Q.i + 1} of ${Q.items.length}</span></div>
      <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i style="width:${pct}%"></i></div>
      <div class="icard question">
        <div class="icard-head"><span>What matches this term?</span></div>
        <div class="face-text ${textSize(it.q)}">${esc(it.q)}</div>
      </div>
      <div class="opts">${opts}</div>
      ${answered ? `
        <div class="feedback" role="status">
          <b>${it.opts[Q.picked] === it.a ? 'Correct' : 'Not quite. The right answer is highlighted'}</b>
          <button class="btn primary" data-act="nextQ">${last ? 'See results' : 'Next question'}</button>
        </div>` : ''}`;
  }

  /* ---------- shared deck import ---------- */

  const importLoading = () => '<div id="imp"><p class="muted">Opening shared deck...</p></div>';

  function importBody(p) {
    const preview = p.cards.slice(0, 5).map(c => `
      <div class="crow"><div class="ct">${esc(c[0])}</div><div class="cd">${esc(c[1])}</div></div>`).join('');
    return `
      <div class="empty">
        <h1>${esc(p.name)}</h1>
        <p class="lead">Someone shared this deck with you. It has ${plural(p.cards.length, 'card')}.</p>
        <div class="actions">
          <button class="btn primary" data-act="addImported">${icon('plus')} Add to my decks</button>
          <a class="btn" href="#/">No thanks</a>
        </div>
        <h2 class="section">Preview</h2>
        <div class="clist">${preview}</div>
        ${p.cards.length > 5 ? `<p class="muted hint">and ${p.cards.length - 5} more</p>` : ''}
      </div>`;
  }

  const importError = () => `
    <div class="empty">
      <h1>This link doesn't open</h1>
      <p class="muted">It may have been cut off when it was copied. Ask the sender to share it again.</p>
      <div class="actions"><a class="btn primary" href="#/">Go to your decks</a></div>
    </div>`;

  C.V = { shell, notFound, home, deck, study, quiz, importLoading, importBody, importError };
})(window.Cramsly);

/* ---- app.js: routing, buttons, forms, keyboard ---- */
/* Cramsly: app wiring. Routing, button actions, forms, keyboard shortcuts. */
(function (C) {
  'use strict';

  const V = C.V;
  const st = C.state = { study: null, quiz: null, editing: null, imp: null, focus: null, shareUrl: '', cardFilter: '' };
  const $ = sel => document.querySelector(sel);
  const app = $('#app');
  const dlg = $('#dlg');

  /* ---------- small helpers ---------- */

  let toastTimer;
  let undoAction = null;
  C.toast = (msg, undoFn) => {
    const t = $('#toast');
    undoAction = undoFn || null;
    if (undoFn) {
      t.innerHTML = C.esc(msg) + ' <button class="undo-btn" data-act="undoDelete">Undo</button>';
    } else {
      t.textContent = msg;
    }
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.classList.remove('show'); undoAction = null; }, undoFn ? 5000 : 2400);
  };

  function dialog(html) {
    dlg.innerHTML = `<div class="dbody">${html}</div>`;
    if (!dlg.open) dlg.showModal();
    const first = dlg.querySelector('input, textarea');
    if (first) first.focus();
  }
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });

  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  /* ---------- router ---------- */

  function render(keepScroll) {
    const [page, arg, opt] = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);

    if (page !== 'study') st.study = null;
    if (page !== 'quiz') st.quiz = null;
    if (page !== 'deck') { st.editing = null; st.cardFilter = ''; }

    let html;
    let key = page || 'home';
    if (!page) html = V.home();
    else if (page === 'deck') html = V.deck(arg);
    else if (page === 'study') html = V.study(arg, opt === 'all');
    else if (page === 'quiz') html = V.quiz(arg);
    else if (page === 'import' && arg) html = V.importLoading();
    else { html = V.notFound(); key = 'other'; }

    app.innerHTML = V.shell(html, key);
    if (!keepScroll) window.scrollTo(0, 0);

    if (page === 'import' && arg) loadImport(arg);

    if (st.focus) {
      const el = $(st.focus);
      if (el) el.focus();
      st.focus = null;
    }

    // Wire up card search input
    const searchInput = $('#cardSearch');
    if (searchInput) {
      searchInput.addEventListener('input', e => {
        C.state.cardFilter = e.target.value;
        render(true);
        const si = $('#cardSearch');
        if (si) { si.focus(); si.selectionStart = si.selectionEnd = si.value.length; }
      });
    }
  }

  async function loadImport(payload) {
    try {
      const deck = await C.decodeDeck(payload);
      if (!location.hash.startsWith('#/import/')) return;
      st.imp = deck;
      $('#imp').innerHTML = V.importBody(deck);
    } catch (e) {
      const box = $('#imp');
      if (box) box.innerHTML = V.importError();
    }
  }

  /* ---------- study + quiz steps ---------- */

  function flip() {
    const card = $('#c3d');
    if (!card || card.classList.contains('flipped')) return;
    card.classList.add('flipped');
    $('#pre').hidden = true;
    $('#rate').hidden = false;
  }

  function rate(r) {
    const S = st.study;
    const card = $('#c3d');
    if (!S || !S.queue.length || !card || !card.classList.contains('flipped')) return;
    const d = C.deck(S.deckId);
    const id = S.queue.shift();
    const c = d.cards.find(x => x.id === id);
    if (c) {
      Object.assign(c, C.schedule(c, r));
      if (r === 0) { S.queue.push(id); S.again++; } else S.done++;
    } else {
      S.done++;
    }
    C.save();
    render(true);
  }

  function pick(i) {
    const Q = st.quiz;
    if (!Q || Q.picked !== null) return;
    const it = Q.items[Q.i];
    Q.picked = i;
    if (it.opts[i] === it.a) Q.score++; else Q.missed.push(it);
    st.focus = '[data-act="nextQ"]';
    render(true);
  }

  function nextQ() {
    const Q = st.quiz;
    if (!Q || Q.picked === null) return;
    Q.i++;
    Q.picked = null;
    render();
  }

  /* ---------- button actions (data-act="...") ---------- */

  const actions = {
    close: () => dlg.close(),

    newDeck: () => dialog(`
      <form data-form="newDeck">
        <h2>New deck</h2>
        <label class="field"><span>Deck name</span><input name="name" maxlength="80" autocomplete="off" required placeholder="e.g. Spanish Vocabulary"></label>
        <div class="actions">
          <button class="btn primary" type="submit">Create deck</button>
          <button class="btn" type="button" data-act="close">Cancel</button>
        </div>
      </form>`),

    sample: () => {
      const d = C.makeDeck('Sample: cell biology', C.SAMPLE);
      C.db.decks.unshift(d);
      C.save();
      location.hash = '#/deck/' + d.id;
    },

    renameDeck: el => {
      const d = C.deck(el.dataset.deck);
      if (!d) return;
      dialog(`
        <form data-form="renameDeck" data-deck="${d.id}">
          <h2>Rename deck</h2>
          <label class="field"><span>Deck name</span><input name="name" maxlength="80" autocomplete="off" required value="${C.esc(d.name)}"></label>
          <div class="actions">
            <button class="btn primary" type="submit">Save name</button>
            <button class="btn" type="button" data-act="close">Cancel</button>
          </div>
        </form>`);
    },

    delDeck: el => {
      const d = C.deck(el.dataset.deck);
      if (!d) return;
      if (!confirm(`Delete "${d.name}" and its ${plural(d.cards.length, 'card')}? This can't be undone.`)) return;
      C.db.decks.splice(C.db.decks.indexOf(d), 1);
      C.save();
      location.hash = '#/';
    },

    editCard: el => {
      st.editing = el.dataset.id;
      // If called from quiz results, navigate to the deck page
      const deckId = el.dataset.deck || (st.quiz && st.quiz.deckId);
      if (deckId && location.hash.indexOf('/deck/') === -1) {
        location.hash = '#/deck/' + deckId;
      } else {
        render(true);
      }
    },
    cancelEdit: () => { st.editing = null; render(true); },

    delCard: el => {
      const d = C.deck(el.dataset.deck);
      if (!d) return;
      const cardId = el.dataset.id;
      const idx = d.cards.findIndex(c => c.id === cardId);
      if (idx === -1) return;
      const removed = d.cards.splice(idx, 1)[0];
      C.save();
      render(true);
      C.toast('Card deleted', () => {
        d.cards.splice(idx, 0, removed);
        C.save();
        render(true);
      });
    },

    undoDelete: () => {
      if (undoAction) {
        undoAction();
        undoAction = null;
        const t = $('#toast');
        t.classList.remove('show');
        clearTimeout(toastTimer);
      }
    },

    editFromStudy: el => {
      st.editing = el.dataset.id;
      location.hash = '#/deck/' + st.study.deckId;
    },

    flip,
    rate: el => rate(+el.dataset.r),
    reverse: () => { if (st.study) { st.study.reverse = !st.study.reverse; render(true); } },

    pick: el => pick(+el.dataset.i),
    nextQ,
    retryMissed: () => {
      const Q = st.quiz;
      const d = Q && C.deck(Q.deckId);
      if (!d) return;
      const ids = new Set(Q.missed.map(m => m.cardId));
      st.quiz = C.newQuiz(d, d.cards.filter(c => ids.has(c.id)));
      render();
    },
    quizAgain: () => {
      const d = st.quiz && C.deck(st.quiz.deckId);
      if (!d) return;
      st.quiz = C.newQuiz(d, d.cards);
      render();
    },

    share: async el => {
      const d = C.deck(el.dataset.deck);
      if (!d) return;
      if (!d.cards.length) { C.toast('Add a card before sharing'); return; }
      const payload = await C.encodeDeck(d);
      const url = location.href.split('#')[0] + '#/import/' + payload;
      st.shareUrl = url;
      const notes = [];
      if (location.protocol === 'file:') notes.push('This link only works for other people once Cramsly is hosted online.');
      if (url.length > 8000) notes.push('This deck is large, so the link is long. Some chat apps may cut it off.');
      dialog(`
        <h2>Share "${C.esc(d.name)}"</h2>
        <p class="muted">Anyone with this link can add a copy of the deck to their own library.</p>
        <input id="shareLink" readonly value="${C.esc(url)}" aria-label="Share link">
        ${notes.map(n => `<p class="muted hint">${n}</p>`).join('')}
        <div class="actions">
          <button class="btn primary" data-act="copyLink">Copy link</button>
          ${navigator.share ? '<button class="btn" data-act="nativeShare">Share</button>' : ''}
          <button class="btn" data-act="close">Close</button>
        </div>`);
      $('#shareLink').select();
    },

    copyLink: () => {
      const done = () => C.toast('Link copied');
      const fallback = () => { const i = $('#shareLink'); i.select(); document.execCommand('copy'); done(); };
      if (navigator.clipboard) navigator.clipboard.writeText(st.shareUrl).then(done, fallback);
      else fallback();
    },

    nativeShare: () => {
      navigator.share({ title: 'Cramsly deck', url: st.shareUrl }).catch(() => {});
    },

    addImported: () => {
      if (!st.imp) return;
      const d = C.makeDeck(st.imp.name, st.imp.cards);
      C.db.decks.unshift(d);
      C.save();
      st.imp = null;
      C.toast('Deck added');
      location.hash = '#/deck/' + d.id;
    },

    exportBackup: () => C.exportBackup(),
    importBackup: () => $('#file').click()
  };

  document.addEventListener('click', e => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const fn = actions[el.dataset.act];
    if (fn) fn(el, e);
  });

  /* ---------- forms (data-form="...") ---------- */

  const forms = {
    newDeck: f => {
      const name = new FormData(f).get('name').trim();
      if (!name) return;
      const d = C.makeDeck(name);
      C.db.decks.unshift(d);
      C.save();
      dlg.close();
      st.focus = '[name="t"]';
      location.hash = '#/deck/' + d.id;
    },

    renameDeck: f => {
      const d = C.deck(f.dataset.deck);
      const name = new FormData(f).get('name').trim();
      if (!d || !name) return;
      d.name = name.slice(0, 80);
      C.save();
      dlg.close();
      render(true);
    },

    addCard: f => {
      const d = C.deck(f.dataset.deck);
      const fd = new FormData(f);
      const t = fd.get('t').trim();
      const def = fd.get('d').trim();
      if (!d) return;
      if (!t || !def) { C.toast('Add both a term and a definition'); return; }
      d.cards.push(C.makeCard(t, def));
      C.save();
      st.focus = '[name="t"]';
      render(true);
    },

    editCard: f => {
      const d = C.deck(f.dataset.deck);
      const c = d && d.cards.find(x => x.id === f.dataset.id);
      const fd = new FormData(f);
      const t = fd.get('t').trim();
      const def = fd.get('d').trim();
      if (!c || !t || !def) return;
      c.t = t;
      c.d = def;
      st.editing = null;
      C.save();
      render(true);
    },

    bulk: f => {
      const d = C.deck(f.dataset.deck);
      const pairs = C.parseBulk(new FormData(f).get('text'));
      if (!d) return;
      if (!pairs.length) { C.toast('No cards found. Put the term and definition on one line.'); return; }
      pairs.forEach(p => d.cards.push(C.makeCard(p[0], p[1])));
      C.save();
      render(true);
      C.toast(`Imported ${plural(pairs.length, 'card')}`);
    }
  };

  document.addEventListener('submit', e => {
    const f = e.target.closest('[data-form]');
    if (!f) return;
    e.preventDefault();
    const fn = forms[f.dataset.form];
    if (fn) fn(f);
  });

  $('#file').addEventListener('change', e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    C.importBackup(file)
      .then(n => { render(true); C.toast(`Restored ${plural(n, 'deck')}`); })
      .catch(() => C.toast('That file is not a Cramsly backup'));
  });

  /* ---------- keyboard ---------- */

  document.addEventListener('keydown', e => {
    const t = e.target;

    // In the add-card form, Enter adds the card and Shift+Enter makes a new line.
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && t.matches && t.matches('form[data-form="addCard"] textarea')) {
      e.preventDefault();
      t.form.requestSubmit();
      return;
    }

    if (dlg.open || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;

    const page = location.hash.replace(/^#\/?/, '').split('/')[0];

    if (page === 'study' && st.study && st.study.queue.length) {
      const flipped = $('#c3d') && $('#c3d').classList.contains('flipped');
      if (e.key === ' ' || e.key === 'Enter') {
        if (!flipped) { e.preventDefault(); flip(); }
      } else if (flipped && ['1', '2', '3'].includes(e.key)) {
        rate(+e.key - 1);
      }
    } else if (page === 'quiz' && st.quiz && st.quiz.i < st.quiz.items.length) {
      const Q = st.quiz;
      if (Q.picked === null && ['1', '2', '3', '4'].includes(e.key) && +e.key <= Q.items[Q.i].opts.length) pick(+e.key - 1);
      else if (Q.picked !== null && e.key === 'Enter') { e.preventDefault(); nextQ(); }
    }
  });

  /* ---------- go ---------- */

  window.addEventListener('hashchange', () => render());
  render();
})(window.Cramsly);
