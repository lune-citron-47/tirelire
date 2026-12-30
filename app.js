import * as V from './vault.js';
import * as L from './logic.js';
import { createCard } from './card.js';

const STORE = 'tirelire.coffre';
const TRIES = 'tirelire.essais';     // codes faux de suite, et fin de la pause
const HIDDEN_LOCK_MS = 60_000;      // verrouille après 1 min en arrière-plan
const IDLE_LOCK_MS = 5 * 60_000;    // ou 5 min sans toucher l'écran

const $ = (id) => document.getElementById(id);
const screen = $('screen'), tabs = $('tabs'), curtain = $('curtain');

const card = createCard();

let lock = null, data = null, tab = 'home', month = '', showAll = false;
let saving = Promise.resolve();
let hiddenAt = 0, lastTouch = Date.now();

// ---------- Outils d'affichage (jamais de innerHTML : tout passe en texte) ----------
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
  return el;
}
const btn = (label, onclick, cls = '') => h('button', { type: 'button', class: `btn ${cls}`, onclick }, label);
const today = () => L.isoDate(new Date());
const parseDay = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
const dayText = (iso) => parseDay(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
const ymText = (ym) => `${/^\d{4}-(04|08|10)/.test(ym) ? 'd’' : 'de '}${monthText(ym)}`;
const monthText = (ym) => parseDay(`${ym}-01`).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
const newId = () => crypto.randomUUID();

let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').textContent = ''; }, 3500);
}

function bar(value, max) {
  const fill = h('i');
  fill.style.width = `${Math.min(100, max ? (value / max) * 100 : 0)}%`;
  return h('div', { class: `bar${value > max ? ' over' : ''}`, 'aria-hidden': 'true' }, fill);
}

// ---------- Enregistrement ----------
function save() {
  const snapshot = structuredClone(data), using = lock;
  saving = saving.then(async () => {
    localStorage.setItem(STORE, await V.seal(using, snapshot));
  }).catch(() => toast("L'enregistrement a échoué. Fais une sauvegarde puis réessaie."));
  return saving;
}
function commit(message) { save(); render(); if (message) toast(message); }

function lockNow() {
  if (!lock) return;
  lock = null; data = null;
  document.querySelectorAll('dialog').forEach((d) => d.remove());
  $('toast').textContent = '';
  card.clear();
  showLock();
}

function enter(opened) {
  lock = opened.lock; data = opened.data; data.accounts ||= [];
  L.dropDays(data);
  if (!data.subs.length) data.byHand = true;
  tab = 'home'; showAll = false; month = L.monthOf(today()); lastTouch = Date.now();
  navigator.storage?.persist?.().catch(() => {});
  render();
  if (!data.byHand) offerClean();
}

/** Une seule fois, pour des données d'avant la validation à la main. */
function offerClean() {
  const done = (clean) => () => {
    data.byHand = true;
    if (clean) { L.clearRecurring(data, newId); tab = 'subs'; }
    dlg.close(); commit(clean ? 'Tout est en attente' : 'Rien de changé');
  };
  const dlg = sheet('Repartir au propre ?', h('form', {},
    h('p', {}, 'Tes rentrées et tes charges gardent leur nom et repassent en attente. Leurs montants, leurs dates et ce qui était déjà marqué reçu ou payé sont effacés.'),
    h('p', {}, 'Les lignes groupées, comme « A, B et C », sont séparées.'),
    h('p', { class: 'soft' }, 'Ton budget, tes dépenses et ton épargne ne bougent pas.'),
    btn('Tout remettre en attente', done(true), 'wide'), btn('Garder mes montants', done(false), 'plain wide')));
}

// ---------- Fenêtres ----------
function sheet(title, content) {
  const dlg = h('dialog', { 'aria-label': title },
    h('div', { class: 'row' }, h('h2', {}, title),
      h('button', { type: 'button', class: 'icon', 'aria-label': 'Fermer', onclick: () => dlg.close() }, '×')),
    content);
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  return dlg;
}

/** fields: [{name,label,type,value,options,hint}] ; submit(values) renvoie un texte d'erreur ou rien. */
function formSheet({ title, fields, action = 'Enregistrer', submit, remove, removeLabel = 'Supprimer' }) {
  const error = h('p', { class: 'error', role: 'alert' });
  const inputs = {};
  const form = h('form', { novalidate: true, autocomplete: 'off' });
  for (const f of fields) {
    const input = f.options
      ? h('select', {}, f.options.map(([v, t]) => h('option', { value: v }, t)))
      : h('input', {
        type: f.type === 'amount' ? 'text' : f.type === 'code' ? 'password' : f.type || 'text',
        inputmode: f.type === 'amount' ? 'decimal' : f.type === 'code' ? 'numeric' : undefined,
        placeholder: f.type === 'amount' ? '0,00' : undefined,
        maxlength: f.type === 'password' ? 200 : f.type === 'code' ? 4 : 60,
        autocomplete: f.autocomplete || 'off',
      });
    if (f.value !== undefined) input.value = f.value;
    inputs[f.name] = input;
    form.append(h('label', {}, f.label, input, f.hint && h('span', { class: 'soft' }, f.hint)));
  }
  const go = h('button', { type: 'submit', class: 'btn wide' }, action);
  form.append(error, go);
  if (remove) form.append(btn(removeLabel, () => { dlg.close(); remove(); }, 'danger'));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (go.disabled) return;
    error.textContent = ''; go.disabled = true;
    try {
      const values = Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.type === 'password' ? i.value : i.value.trim()]));
      const problem = await submit(values);
      if (problem) error.textContent = problem; else dlg.close();
    } catch { error.textContent = "Ça n'a pas marché. Réessaie."; }
    go.disabled = false;
  });
  const dlg = sheet(title, form);
}

function confirmSheet(title, text, action, run) {
  const dlg = sheet(title, h('form', {}, h('p', {}, text),
    btn(action, () => { dlg.close(); run(); }, 'wide'), btn('Annuler', () => dlg.close(), 'plain wide')));
}

const AMOUNT_ERROR = 'Indique un montant, par exemple 12,50.';
const FUTURE_ERROR = "Cette date n'est pas encore passée.";
const categoryOptions = L.CATEGORIES.map((c) => [c, c]);

// ---------- Écran verrouillé ----------
const onIphoneInSafari = () => /iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone;

const readTries = () => {
  try { const { n, until } = JSON.parse(localStorage.getItem(TRIES)); return { n: n || 0, until: until || 0 }; }
  catch { return { n: 0, until: 0 }; }
};
const codeInput = () => h('input', { type: 'password', inputmode: 'numeric', maxlength: 4, autocomplete: 'off', class: 'big code' });

function codeForm(isNew) {
  const error = h('p', { class: 'error', role: 'alert' });
  const code = codeInput(), again = codeInput();
  const go = h('button', { class: 'btn wide', type: 'submit' }, isNew ? 'Commencer' : 'Ouvrir');
  const form = h('form', {
    novalidate: true,
    onsubmit: async (e) => {
      e.preventDefault();
      if (go.disabled) return;
      error.textContent = '';
      if (isNew) {
        const p = V.codeProblem(code.value) || (code.value !== again.value ? 'Les deux codes sont différents.' : '');
        if (p) { error.textContent = p; return; }
      } else {
        const wait = Math.ceil((readTries().until - Date.now()) / 1000);
        if (wait > 0) {
          code.value = '';
          error.textContent = `Trop d'essais. Réessaie dans ${wait > 90 ? `${Math.ceil(wait / 60)} minutes` : `${wait} secondes`}.`;
          return;
        }
      }
      go.disabled = true;
      try {
        if (isNew) {
          const fresh = { lock: await V.newLock(code.value), data: L.emptyData() };
          localStorage.setItem(STORE, await V.seal(fresh.lock, fresh.data));
          enter(fresh);
        } else {
          await saving; // un enregistrement en cours doit finir avant la relecture
          const opened = await V.open(localStorage.getItem(STORE), code.value);
          localStorage.removeItem(TRIES);
          enter(opened);
        }
      } catch (err) {
        go.disabled = false; code.value = '';
        if (err instanceof V.WrongPassphrase) {
          const n = readTries().n + 1;
          localStorage.setItem(TRIES, JSON.stringify({ n, until: Date.now() + V.pauseAfter(n) }));
          error.textContent = 'Code incorrect.';
          code.focus();
        } else error.textContent = "Impossible d'ouvrir Tirelire sur cet appareil.";
      }
    },
  },
  h('label', {}, isNew ? 'Ton code à 4 chiffres' : 'Code', code),
  isNew && h('label', {}, 'Encore une fois', again),
  error, go);
  if (!isNew) code.addEventListener('input', () => { if (code.value.length === 4) form.requestSubmit(); });
  return form;
}

function showLock() {
  tabs.hidden = true;
  screen.className = 'lock';
  const exists = localStorage.getItem(STORE) !== null;
  if (exists) {
    screen.replaceChildren(
      h('h1', {}, 'Tirelire'), codeForm(false),
      btn('Code oublié ?', () => {
        const dlg = sheet('Code oublié', h('form', {},
          h('p', {}, "Personne ne peut le retrouver. Tu peux restaurer une sauvegarde avec son mot de passe et choisir un nouveau code, ou repartir de zéro."),
          btn('Restaurer une sauvegarde', () => { dlg.close(); restore(); }, 'plain wide'),
          btn('Tout effacer', () => { dlg.close(); eraseAll(); }, 'danger')));
      }, 'danger small'));
  } else {
    screen.replaceChildren(...[
      h('h1', {}, 'Ton argent, rien que pour toi'),
      onIphoneInSafari() && h('p', { class: 'note' },
        "Avant de commencer : touche Partager, puis « Sur l'écran d'accueil », et ouvre Tirelire depuis son icône. Les données saisies ici dans Safari n'y seraient pas copiées."),
      h('p', {}, 'Choisis un code à 4 chiffres pour ouvrir Tirelire. Évite celui de ta carte bancaire ou de ton iPhone.'),
      h('p', { class: 'note' }, 'Si tu oublies ce code, seule une sauvegarde te permettra de retrouver tes données.'),
      codeForm(true),
      btn("J'ai déjà une sauvegarde", restore, 'plain')].filter(Boolean));
  }
}

// ---------- Écrans ----------
function header(title, action) { return h('div', { class: 'row top' }, h('h1', {}, title), action || h('div', { class: 'sky', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'))); }
function monthPicker() {
  const go = (n) => () => { month = L.shiftMonth(month, n); showAll = false; render(); };
  return h('div', { class: 'row month' },
    h('button', { type: 'button', class: 'icon', 'aria-label': 'Mois précédent', onclick: go(-1) }, '‹'),
    h('span', {}, monthText(month)),
    h('button', { type: 'button', class: 'icon', 'aria-label': 'Mois suivant', onclick: go(1) }, '›'));
}
function empty(text, label, action) { return h('div', { class: 'empty' }, h('p', {}, text), label && btn(label, action)); }

function moveItem(t) {
  const income = t.type === 'income';
  return h('li', {}, h('button', { type: 'button', class: 'item row', onclick: () => editMove(t) },
    h('div', {}, h('b', {}, t.note || t.category),
      h('div', { class: 'soft' }, [t.date === today() ? "Aujourd'hui" : dayText(t.date), t.note && !t.sub && t.category].filter(Boolean).join(', '))),
    h('span', { class: `amount${income ? ' good' : ''}` }, `${income ? '+ ' : ''}${L.money(t.amount)}`)));
}

const nextText = (sub) => monthText(L.monthOf(sub.next));
function dueText(sub) {
  const ym = L.monthOf(sub.next), now = L.monthOf(today());
  return ym === now ? 'En attente' : ym < now ? `En attente depuis ${nextText(sub)}` : `En attente pour ${nextText(sub)}`;
}
function subItem(s) {
  const usual = L.usualAmount(data, s);
  return h('li', { class: 'item row' },
    h('button', { type: 'button', class: 'plainly', 'aria-label': `Modifier ${s.name}`, onclick: () => editSub(s) },
      h('b', {}, s.name), h('div', { class: 'soft' }, dueText(s)),
      h('div', { class: 'soft' }, usual ? `D'habitude ${L.money(usual)}${s.period === 'yearly' ? ' par an' : ''}` : 'Montant à noter')),
    btn(s.income ? 'Reçu' : 'Payé', () => settleSub(s), 'plain small'));
}
const subList = (subs) => h('ul', { class: 'list' }, subs.map(subItem));
const line = (label, cents, cls = '') => h('li', { class: `item row ${cls}` }, h('span', {}, label), h('span', { class: 'amount' }, L.money(cents)));

function paceText(left) {
  const p = L.pace(left, today());
  if (p.days === 1) return "C'est le dernier jour du mois.";
  return p.days > 7 ? `Environ ${L.shortMoney(p.perWeek)} par semaine jusqu'au ${dayText(p.end)}.` : `Pour les ${p.days} derniers jours du mois.`;
}

const span = (years, months) => [years && `${years} an${years > 1 ? 's' : ''}`, months && `${months} mois`].filter(Boolean).join(' et ') || 'moins d’un mois';

function accountItem(a) {
  const five = a.pea && a.opened && L.peaFiveYears(a.opened, today());
  return h('li', {}, h('button', { type: 'button', class: 'item row', onclick: () => editAccount(a) },
    h('div', {}, h('b', {}, a.name),
      h('div', { class: 'soft' }, `Noté le ${dayText(a.updated)}`),
      five && h('div', { class: 'soft' }, five.done ? 'Tes 5 ans sont passés' : `5 ans le ${dayText(five.date)} ${five.date.slice(0, 4)}, dans ${span(five.years, five.months)}`)),
    h('span', { class: 'amount' }, L.money(a.amount))));
}

function goalLines(g) {
  const p = L.goalPlan(g, today());
  if (!p.remaining) return ['Objectif atteint.'];
  const onTime = p.reached && g.by && p.reached <= g.by;
  return [
    p.reached && `À ${L.shortMoney(g.monthly)} par mois, tu y es vers la fin ${ymText(p.reached)}${onTime ? ', à temps' : ''}.`,
    p.need && !onTime && `Pour ${monthText(g.by)}, il faudrait environ ${L.shortMoney(p.need)} par mois.`,
    p.late && `La date prévue (${monthText(g.by)}) est arrivée. Tu peux la changer.`,
  ].filter(Boolean);
}

function goalItem(g) {
  return h('li', { class: 'block' },
    h('div', { class: 'row' }, h('b', {}, g.name), h('span', { class: 'amount' }, `${Math.floor((g.saved / g.target) * 100)} %`)),
    h('div', { class: g.saved >= g.target ? 'won' : '' }, bar(Math.min(g.saved, g.target), g.target)),
    h('p', {}, `${L.shortMoney(g.saved)} sur ${L.shortMoney(g.target)}`),
    goalLines(g).map((x) => h('p', { class: 'soft' }, x)),
    h('div', { class: 'actions' }, btn('Mettre de côté', () => moveGoal(g, 1), 'plain small'),
      g.saved > 0 && btn('Retirer', () => moveGoal(g, -1), 'plain small'), btn('Modifier', () => editGoal(g), 'plain small')));
}

/** « Et si je mettais… » : le résultat suit le curseur, rien n'est enregistré avant qu'il soit relâché. */
function future() {
  const { room } = L.usualMonth(data), rest = room === null || !data.daily ? null : room - data.daily;
  const start = data.saving ?? Math.max(0, Math.floor((rest || 0) / 1000) * 1000);
  const max = Math.max(50000, Math.ceil(start / 10000) * 10000, Math.ceil((rest || 0) / 10000) * 10000);
  const slider = h('input', { type: 'range', min: 0, max: max / 100, step: 10, 'aria-label': 'Épargne par mois en euros' });
  slider.value = start / 100;
  const title = h('strong', { class: 'amount' }), comment = h('p', { class: 'soft' });
  const rows = [1, 3, 5].map((n) => ({ n, cell: h('span', { class: 'amount' }) }));
  const missing = data.goals.reduce((sum, g) => sum + Math.max(0, g.target - g.saved), 0);
  const free = L.savingsSummary(data).free;
  const show = () => {
    const cents = Number(slider.value) * 100;
    title.textContent = L.shortMoney(cents);
    slider.setAttribute('aria-valuetext', `${L.shortMoney(cents)} par mois`);
    rows.forEach((r) => { r.cell.textContent = L.shortMoney(L.project(data, cents, r.n)); });
    const after = free + cents * 60 - missing;
    comment.textContent = [
      missing > 0 && (after >= 0 ? `Dans 5 ans, tous tes projets payés, il te resterait ${L.shortMoney(after)}.`
        : `Pour payer tous tes projets d'ici 5 ans, il manquerait ${L.shortMoney(-after)}.`),
      rest !== null && cents > rest && (rest > 0 ? `Attention : d'habitude, il te reste environ ${L.shortMoney(rest)} par mois.`
        : "Attention : avec ton budget actuel, il ne reste rien à épargner d'habitude."),
    ].filter(Boolean).join(' ');
  };
  slider.addEventListener('input', show);
  slider.addEventListener('change', () => { data.saving = Number(slider.value) * 100; save(); });
  show();
  return [
    h('h2', {}, 'Et dans 5 ans ?'),
    h('div', { class: 'empty future' },
      h('div', { class: 'row' }, h('span', {}, 'Si tu épargnes par mois'), title), slider,
      h('ul', {}, rows.map((r) => h('li', { class: `row${r.n === 5 ? ' total' : ''}` }, h('span', {}, `Dans ${r.n} an${r.n > 1 ? 's' : ''}`), r.cell))), comment),
    h('p', { class: 'soft under' }, `Estimation sans intérêts, si tu ne retires rien.${data.accounts.some((x) => x.pea) ? ' Ton PEA est à part : sa valeur peut monter ou baisser.' : ''}`),
  ];
}

const views = {
  home() {
    const s = L.dailySummary(data, month), over = s.left < 0;
    const cats = L.byCategory(s.list), charges = L.paidCharges(data, month).reduce((sum, x) => sum + x.amount, 0);
    const few = showAll ? s.list : s.list.slice(0, 5);
    if (data.daily) {
      card.update({
        left: L.shortMoney(Math.abs(s.left)), leftLabel: over ? 'au-dessus du budget' : 'il te reste',
        spent: L.shortMoney(s.spent), spentLabel: 'dépensés', share: L.spentShare(s.spent, L.budgetFor(data, month)),
      });
    }
    return [
      h('div', { class: 'row top' }, monthPicker(),
        h('button', { type: 'button', class: 'btn plain small', onclick: settings }, 'Réglages')),
      data.daily ? card.el : h('div', { class: 'empty' },
        h('h1', {}, 'Combien pour ton quotidien ?'),
        h('p', { class: 'soft' }, 'Courses, sorties, shopping, petites dépenses. Ton loyer et tes abonnements sont à part.'),
        btn('Choisir mon budget', editDaily)),
      data.daily > 0 && s.left > 0 && month === L.monthOf(today()) && h('p', { class: 'soft pace' }, paceText(s.left)),
      btn('Noter une dépense', () => editMove(), data.daily ? 'wide note-it' : 'wide plain note-it'),
      month === L.monthOf(today()) && L.backupDue(data, today()) && h('div', { class: 'note remind' },
        h('p', {}, data.backedUp ? `Ta dernière sauvegarde date du ${dayText(data.backedUp)}.` : "Tu n'as pas encore de sauvegarde."),
        h('div', { class: 'actions' }, btn('Sauvegarder', backup, 'small'), btn('Plus tard', later, 'plain small'))),
      h('h2', {}, 'Dernières dépenses'),
      s.list.length ? h('ul', { class: 'list' }, few.map(moveItem)) : h('p', { class: 'soft' }, 'Rien de noté ce mois-ci.'),
      s.list.length > few.length && btn(`Voir les ${s.list.length} dépenses`, () => { showAll = true; render(); }, 'plain wide more'),
      cats.length > 0 && h('h2', {}, 'Où part ton argent'),
      cats.length > 0 && h('ul', { class: 'list' }, cats.map((c) => h('li', { class: 'block' },
        h('div', { class: 'row' }, h('span', {}, c.category), h('span', { class: 'amount' }, L.money(c.amount))), bar(c.amount, s.spent)))),
      cats.length > 0 && charges > 0 && h('p', { class: 'soft under' }, `Et ${L.money(charges)} de charges payées, à part de ce budget.`),
    ];
  },
  goals() {
    const s = L.savingsSummary(data), any = data.accounts.length > 0;
    return [
      header('Épargne'),
      any && h('section', { class: 'hero' }, h('span', { class: 'soft' }, s.pea ? 'Ton épargne, sans le PEA' : 'Ton épargne'), h('strong', {}, L.money(s.available)),
        s.reserved > 0 && h('span', { class: 'soft' }, s.free >= 0 ? `${L.shortMoney(s.reserved)} pour tes projets, ${L.shortMoney(s.free)} libres`
          : `Tes projets réservent ${L.shortMoney(-s.free)} de plus que ce que tu as.`)),

      h('div', { class: 'row title' }, h('h2', {}, 'Où elle est'), any && btn('Ajouter', () => editAccount(), 'plain small')),
      any ? h('ul', { class: 'list' }, data.accounts.map(accountItem))
        : empty('Livret A, compte épargne, PEA : note ce que tu as sur chacun. Tu mets les montants à jour quand tu veux.', 'Ajouter un compte', () => editAccount()),

      h('div', { class: 'row title' }, h('h2', {}, 'Tes projets'), data.goals.length > 0 && btn('Ajouter', () => editGoal(), 'plain small')),
      data.goals.length ? h('ul', { class: 'list' }, data.goals.map(goalItem))
        : empty('Un logement, un voyage, des études. Même une idée floue suffit pour commencer.', 'Ajouter un projet', () => editGoal()),

      ...(any ? future() : []),
    ];
  },
  subs() {
    const now = today(), s = L.chargesSummary(data, now), pays = L.incomesOf(data);
    const split = L.splitIncome(data, now), passed = L.settledMoves(data, now);
    const nothing = !s.due.length && !s.later.length, missing = L.missingAmounts(data, L.chargesOf(data));
    return [
      header('Charges'),
      !nothing && h('section', { class: 'hero' }, h('span', { class: 'soft' }, 'Encore à payer ce mois-ci'), h('strong', {}, s.toPay || !s.unknown ? L.money(s.toPay) : `${s.unknown} en attente`),
        s.toPay > 0 && s.unknown > 0 && h('span', { class: 'soft' }, `Sans compter ${s.unknown} montant${s.unknown > 1 ? 's' : ''} à noter. `),
        s.paid > 0 && h('span', { class: 'soft' }, `${L.money(s.paid)} déjà payés`)),

      h('div', { class: 'row title' }, h('h2', {}, 'Ce que tu reçois'), pays.length > 0 && btn('Ajouter', () => editSub(null, true), 'plain small')),
      pays.length ? subList(pays.sort((a, b) => a.next.localeCompare(b.next)))
        : empty("Ta paie, et ce qu'on te verse chaque mois. Rien n'est compté avant que tu touches « Reçu ».", 'Ajouter ma paie', () => editSub(null, true)),

      split.received > 0 && h('h2', {}, 'Répartir ce que tu as reçu'),
      split.received > 0 && missing > 0 && h('ul', { class: 'list' }, line('Reçu', split.received, 'total')),
      split.received > 0 && missing > 0 && h('p', { class: 'soft under' }, `Il manque le montant de ${missing} charge${missing > 1 ? 's' : ''} pour calculer la répartition.`),
      split.received > 0 && !missing && h('ul', { class: 'list' }, line('Reçu', split.received), line('À garder pour les charges', split.charges),
        data.daily > 0 && line('À virer pour ton quotidien', split.daily),
        line(split.left < 0 ? 'Il manque' : 'Disponible pour épargner', Math.abs(split.left), 'total')),
      split.received > 0 && !missing && h('p', { class: 'soft under' }, 'Charges comptées en moyenne par mois, paiements annuels compris. Les virements restent à faire dans ta banque.'),

      h('div', { class: 'row title' }, h('h2', {}, 'Ce que tu paies'), !nothing && btn('Ajouter', () => editSub(), 'plain small')),
      nothing && empty('Loyer, factures, abonnements : ajoute ce qui revient. Tu confirmes chaque prélèvement quand il est passé.', 'Ajouter une charge', () => editSub()),
      s.due.length > 0 && subList(s.due),
      !nothing && !s.due.length && h('p', { class: 'soft' }, 'Tout est payé pour ce mois-ci.'),
      s.later.length > 0 && h('h2', {}, 'Les mois suivants'),
      s.later.length > 0 && subList(s.later),

      passed.length > 0 && h('h2', {}, 'Déjà passé'),
      passed.length > 0 && h('ul', { class: 'list' }, passed.map(moveItem)),
    ];
  },
};

let shown = '';
function render() {
  if (!data) return;
  screen.classList.remove('lock');
  tabs.hidden = false;
  tabs.querySelectorAll('button').forEach((b) =>
    b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  screen.replaceChildren(...views[tab]().filter(Boolean));
  if (card.el.isConnected) card.play();
  if (shown !== tab) { screen.classList.remove('enter'); void screen.offsetWidth; screen.classList.add('enter'); }
  if (shown !== tab) window.scrollTo(0, 0);
  shown = tab;
}

// ---------- Saisie ----------
function editMove(t) {
  const lastUsed = data.transactions.filter((x) => !x.charge && L.DAILY_CATEGORIES.includes(x.category)).at(-1)?.category;
  const chosen = t?.category || lastUsed || L.DAILY_CATEGORIES[0];
  const choices = L.DAILY_CATEGORIES.includes(chosen) ? L.DAILY_CATEGORIES : [chosen, ...L.DAILY_CATEGORIES];
  const amount = h('input', { type: 'text', inputmode: 'decimal', placeholder: '0,00', maxlength: 12, autocomplete: 'off', class: 'big', autofocus: true });
  const date = h('input', { type: 'date' }), note = h('input', { type: 'text', maxlength: 60, autocomplete: 'off' });
  if (t) { amount.value = L.amountInput(t.amount); note.value = t.note; }
  date.value = t?.date || (month === L.monthOf(today()) ? today() : `${month}-01`);
  const error = h('p', { class: 'error', role: 'alert' });
  const form = h('form', { novalidate: true, autocomplete: 'off' },
    h('label', {}, 'Montant en euros', amount), error,
    !t?.sub && h('fieldset', { class: 'chips' }, h('legend', {}, 'Catégorie'), choices.map((c) => h('label', {},
      h('input', { type: 'radio', name: 'category', value: c, checked: c === chosen }), h('span', {}, c)))),
    h('details', { open: !!t || date.value !== today() }, h('summary', {}, 'Changer la date ou ajouter une note'),
      h('label', {}, 'Date', date), h('label', {}, 'Note', note)),
    h('button', { type: 'submit', class: 'btn wide' }, 'Enregistrer'),
    t && btn('Supprimer', () => { dlg.close(); L.removeMove(data, t); commit(t.sub ? 'Supprimé, de nouveau à valider' : 'Supprimé'); }, 'danger'));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!dlg.open) return;
    const cents = L.parseAmount(amount.value);
    if (!cents) { error.textContent = AMOUNT_ERROR; amount.focus(); return; }
    if (!date.value) { error.textContent = 'Choisis une date.'; return; }
    if (t?.sub && date.value > today()) { error.textContent = FUTURE_ERROR; return; }
    const next = { amount: cents, date: date.value, note: note.value.trim(), category: t?.sub ? t.category : form.elements.category.value };
    if (t) Object.assign(t, next);
    else data.transactions.push({ id: newId(), created: Date.now(), type: 'expense', ...next });
    dlg.close();
    commit(t ? 'Modifié' : `${L.money(cents)} notés`);
  });
  const dlg = sheet(t ? 'Modifier' : 'Noter une dépense', form);
  if (!t) amount.focus();
}

function editDaily() {
  const { room, suggested } = L.usualMonth(data), now = L.monthOf(today());
  const amount = h('input', { type: 'text', inputmode: 'decimal', placeholder: '0,00', maxlength: 12, autocomplete: 'off', class: 'big' });
  const start = data.daily || suggested;
  if (start) amount.value = L.amountInput(start);
  const effect = h('p', { class: 'note', 'aria-live': 'polite' }), error = h('p', { class: 'error', role: 'alert' });
  const explain = () => {
    const cents = L.parseAmount(amount.value);
    effect.hidden = room !== null && !cents;
    if (room === null) effect.textContent = "Tu ne sais pas quoi mettre ? Ajoute ta paie et tes charges, avec leurs montants, dans l'onglet Charges : je te proposerai un montant.";
    else if (cents) {
      const rest = room - cents;
      effect.textContent = rest < 0 ? `Avec ce budget, il manquerait environ ${L.shortMoney(-rest)} chaque mois.`
        : rest === 0 ? 'Avec ce budget, tout est utilisé : rien ne reste pour épargner.'
          : `Avec ce budget, il te resterait environ ${L.shortMoney(rest)} par mois pour épargner.`;
    }
  };
  amount.addEventListener('input', explain);
  const form = h('form', { novalidate: true, autocomplete: 'off' },
    h('label', {}, 'Montant par mois en euros', amount), error, effect,
    room !== null && h('p', { class: 'soft' }, room > 0
      ? `D'habitude, il te reste ${L.shortMoney(room)} par mois une fois tes charges payées.`
      : "D'habitude, tes charges prennent tout ce que tu reçois."),
    suggested && data.daily > 0 && data.daily !== suggested && btn(`Mettre ${L.shortMoney(suggested)}`, () => { amount.value = L.amountInput(suggested); explain(); }, 'plain wide'),
    h('button', { type: 'submit', class: 'btn wide' }, 'Enregistrer'),
    data.daily > 0 && h('p', { class: 'soft' }, `Le changement compte à partir de ${monthText(now)}. Les mois passés ne bougent pas.`));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!dlg.open) return;
    const cents = L.parseAmount(amount.value);
    if (!cents) { error.textContent = AMOUNT_ERROR; amount.focus(); return; }
    L.setBudget(data, now, cents);
    dlg.close(); commit('Budget enregistré');
  });
  explain();
  const dlg = sheet('Mon budget du quotidien', form);
}

function editAccount(a) {
  formSheet({
    title: a ? 'Modifier' : 'Nouveau compte',
    fields: [
      { name: 'name', label: 'Nom', value: a?.name || '' },
      { name: 'amount', label: 'Montant actuel en euros', type: 'amount', value: a ? L.amountInput(a.amount) : '' },
      { name: 'kind', label: 'Type', options: [['', 'Livret ou compte épargne'], ['pea', 'PEA']], value: a?.pea ? 'pea' : '' },
      { name: 'opened', label: 'Pour un PEA : date du premier versement', type: 'date', value: a?.opened || '',
        hint: "Avant 5 ans, retirer de l'argent ferme le plan, sauf cas particuliers. Facultatif." },
    ],
    submit(v) {
      const zero = /^0+([.,]0{1,2})?$/.test(v.amount), amount = zero ? 0 : L.parseAmount(v.amount);
      if (!v.name) return 'Donne un nom.';
      if (amount === null) return AMOUNT_ERROR;
      if (v.kind && v.opened > today()) return FUTURE_ERROR;
      const next = a || { id: newId() };
      Object.assign(next, { name: v.name, amount, updated: today() });
      delete next.pea; delete next.opened;
      if (v.kind) { next.pea = true; if (v.opened) next.opened = v.opened; }
      if (!a) data.accounts.push(next);
      commit('Enregistré');
    },
    remove: a && (() => confirmSheet(`Supprimer « ${a.name} » ?`, "Le compte disparaît de Tirelire. Rien ne change dans ta banque.", 'Supprimer',
      () => { data.accounts = data.accounts.filter((x) => x !== a); commit('Supprimé'); })),
  });
}

function editGoal(g) {
  formSheet({
    title: g ? 'Modifier le projet' : 'Nouveau projet',
    fields: [
      { name: 'name', label: 'Nom', value: g?.name || '' },
      { name: 'target', label: 'Montant à atteindre en euros', type: 'amount', value: g ? L.amountInput(g.target) : '', hint: 'Une estimation suffit.' },
      { name: 'monthly', label: 'Par mois en euros, si tu sais', type: 'amount', value: g?.monthly ? L.amountInput(g.monthly) : '' },
      { name: 'by', label: 'Pour quand, si tu sais', type: 'month', value: g?.by || '' },
    ],
    submit(v) {
      const target = L.parseAmount(v.target), monthly = v.monthly ? L.parseAmount(v.monthly) : undefined;
      if (!v.name) return 'Donne un nom au projet.';
      if (!target || monthly === null) return AMOUNT_ERROR;
      if (v.by && !/^\d{4}-(0[1-9]|1[0-2])$/.test(v.by)) return 'Écris la date comme 2028-06.';
      const next = g || { id: newId(), saved: 0 };
      Object.assign(next, { name: v.name, target });
      delete next.monthly; delete next.by;
      if (monthly) next.monthly = monthly;
      if (v.by) next.by = v.by;
      if (!g) data.goals.push(next);
      commit('Projet enregistré');
    },
    remove: g && (() => confirmSheet(`Supprimer « ${g.name} » ?`, "L'argent réservé redevient libre dans ton épargne.", 'Supprimer',
      () => { data.goals = data.goals.filter((x) => x !== g); commit('Supprimé'); })),
  });
}

function moveGoal(g, sign) {
  const livrets = L.livretsOf(data), add = sign > 0;
  formSheet({
    title: add ? `Mettre de côté : ${g.name}` : `Retirer : ${g.name}`,
    fields: [
      { name: 'amount', label: 'Montant en euros', type: 'amount' },
      livrets.length > 0 && { name: 'account', label: add ? "D'où vient cet argent ?" : 'Où va cet argent ?', value: '',
        options: [['', add ? 'Il est déjà dans mon épargne' : 'Il reste dans mon épargne'],
          ...livrets.map((x) => [x.id, add ? `Je le vire sur : ${x.name}` : `Je le sors de : ${x.name}`])],
        hint: 'Tirelire note le montant. Le virement reste à faire dans ta banque.' },
    ].filter(Boolean),
    submit(v) {
      const amount = L.parseAmount(v.amount), account = livrets.find((x) => x.id === v.account);
      if (!amount) return AMOUNT_ERROR;
      if (!add && amount > g.saved) return `Tu as ${L.money(g.saved)} de côté pour ce projet.`;
      if (!add && account && amount > account.amount) return `Il y a ${L.money(account.amount)} sur ce compte.`;
      const { free } = L.savingsSummary(data);
      if (add && livrets.length && !account && amount > free) return `Il te reste ${L.money(Math.max(0, free))} libres dans ton épargne.`;
      L.moveSaved(g, sign * amount, account, today()); commit('Enregistré');
    },
  });
}

function editSub(s, income = !!s?.income) {
  const firstPay = income && !s && !L.incomesOf(data).length;
  formSheet({
    title: s ? 'Modifier' : income ? "Nouvelle rentrée d'argent" : 'Nouvelle charge',
    fields: [
      { name: 'name', label: 'Nom', value: s?.name || (firstPay ? 'Paie' : '') },
      { name: 'amount', label: 'Montant habituel en euros', type: 'amount', value: s && L.usualAmount(data, s) ? L.amountInput(L.usualAmount(data, s)) : '',
        hint: 'Facultatif. Tu notes le vrai montant à chaque validation.' },
      !income && { name: 'period', label: 'Fréquence', options: [['monthly', 'Tous les mois'], ['yearly', 'Tous les ans']], value: s?.period || 'monthly' },
      { name: 'next', label: income ? 'Prochain mois où tu le reçois' : 'Prochain mois où tu le paies', type: 'month', value: L.monthOf(s?.next || today()) },
      !income && { name: 'category', label: 'Catégorie', options: categoryOptions, value: s?.category || 'Abonnements' },
    ].filter(Boolean),
    submit(v) {
      const amount = v.amount ? L.parseAmount(v.amount) : 0;
      if (!v.name) return 'Donne un nom.';
      if (amount === null) return AMOUNT_ERROR;
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(v.next)) return 'Écris le mois comme 2028-06.';
      const next = { name: v.name, amount, period: v.period || 'monthly', next: `${v.next}-01`, day: 1, category: v.category || '' };
      if (income) next.income = true;
      if (s) Object.assign(s, next); else data.subs.push({ id: newId(), ...next });
      commit('Enregistré');
    },
    remove: s && (() => confirmSheet(`Supprimer « ${s.name} » ?`, 'Les paiements déjà passés restent notés.', 'Supprimer',
      () => { data.subs = data.subs.filter((x) => x !== s); commit('Supprimé'); })),
  });
}

/** Rien ne passe tout seul : elle confirme, avec le vrai montant et la vraie date. */
function settleSub(s) {
  const usual = L.usualAmount(data, s);
  formSheet({
    title: s.income ? `${s.name} : reçu` : `${s.name} : payé`,
    fields: [
      { name: 'amount', label: 'Montant réel en euros', type: 'amount', hint: usual ? `D'habitude ${L.money(usual)}` : undefined },
      { name: 'date', label: s.income ? 'Reçu le' : 'Payé le', type: 'date', value: today() },
    ],
    action: 'Valider',
    submit(v) {
      const amount = L.parseAmount(v.amount);
      if (!amount) return AMOUNT_ERROR;
      if (!v.date) return 'Choisis une date.';
      if (v.date > today()) return FUTURE_ERROR;
      L.settle(data, s, { id: newId(), created: Date.now(), amount, date: v.date });
      commit(`Validé. Le prochain est en attente pour ${nextText(s)}.`);
    },
    remove: () => { s.next = L.nextDue(s); commit(`Passé cette fois. Le prochain est en attente pour ${nextText(s)}.`); },
    removeLabel: 'Sauter cette fois',
  });
}

// ---------- Reflet qui suit le téléphone ----------
const canTilt = () => 'DeviceOrientationEvent' in window && navigator.maxTouchPoints > 0;
let tiltAsked = false;
/** L'iPhone n'accepte cette demande que juste après un toucher, et peut la refaire à chaque ouverture. */
async function askTilt() {
  tiltAsked = true;
  try {
    const ask = DeviceOrientationEvent.requestPermission;
    const ok = !ask || await ask.call(DeviceOrientationEvent) === 'granted';
    card.tilt(ok);
    return ok;
  } catch { return false; }
}
card.el.addEventListener('click', () => { if (data?.tilt && !tiltAsked && canTilt()) askTilt(); });
async function toggleTilt() {
  if (data.tilt) { delete data.tilt; card.tilt(false); commit('Reflet fixe'); return; }
  const ok = await askTilt();
  if (!data) return;
  if (!ok) { toast("L'iPhone n'a pas donné l'autorisation."); return; }
  data.tilt = true; commit('Incline ton téléphone pour voir le reflet');
}

// ---------- Réglages ----------
function settings() {
  const go = (fn) => () => { dlg.close(); fn(); };
  const dlg = sheet('Réglages', h('form', {},
    btn('Verrouiller maintenant', go(lockNow), 'wide'),
    btn('Mon budget du quotidien', go(editDaily), 'plain wide'),
    btn('Faire une sauvegarde chiffrée', go(backup), 'plain wide'),
    btn('Restaurer une sauvegarde', go(restore), 'plain wide'),
    btn('Changer mon code', go(changeCode), 'plain wide'),
    canTilt() && btn(data.tilt ? 'Reflet qui suit le téléphone : activé' : 'Faire suivre le reflet au téléphone', go(toggleTilt), 'plain wide'),
    h('p', { class: 'soft' }, data.backedUp ? `Dernière sauvegarde : ${dayText(data.backedUp)} ${data.backedUp.slice(0, 4)}.` : 'Aucune sauvegarde pour le moment.'),
    h('p', { class: 'soft' }, "Tes données ne quittent ce téléphone que si tu partages une sauvegarde. Sans sauvegarde, perdre le téléphone ou supprimer l'app efface tout."),
    btn('Tout effacer', go(eraseAll), 'danger')));
}

function backup() {
  formSheet({
    title: 'Sauvegarde chiffrée',
    fields: [
      { name: 'pass', label: 'Mot de passe de la sauvegarde', type: 'password', autocomplete: 'new-password',
        hint: "Un vrai mot de passe, plus solide que ton code, car ce fichier sort du téléphone. Garde-le dans l'app Mots de passe de ton iPhone." },
      { name: 'again', label: 'Encore une fois', type: 'password', autocomplete: 'new-password' },
    ],
    action: 'Préparer la sauvegarde',
    async submit(v) {
      const p = V.passphraseProblem(v.pass) || (v.pass !== v.again ? 'Les deux mots de passe sont différents.' : '');
      if (p) return p;
      const text = await V.makeBackup({ ...data, backedUp: today() }, v.pass);
      if (!data) return 'Tirelire s’est verrouillée. Recommence.';
      const file = new File([text], `tirelire-${today()}.json`, { type: 'application/json' });
      // Le partage doit partir directement d'un toucher, d'où ce second bouton.
      const dlg = sheet('Sauvegarde prête', h('form', {},
        h('p', {}, "Le fichier a été relu : il est complet. Range-le dans l'app Fichiers. Sans son mot de passe, personne ne peut l'ouvrir, toi non plus."),
        btn('Enregistrer le fichier', () => { dlg.close(); shareFile(file); }, 'wide')));
    },
  });
}

async function shareFile(file) {
  if (navigator.canShare?.({ files: [file] }) && navigator.maxTouchPoints > 0) {
    try { await navigator.share({ files: [file] }); backedUp(); return; }
    catch (e) { if (e.name === 'AbortError') { toast('Sauvegarde annulée'); return; } }
  }
  const url = URL.createObjectURL(file);
  h('a', { href: url, download: file.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  backedUp();
}
function backedUp() {
  if (!data) return; // verrouillée pendant le partage
  data.backedUp = today(); delete data.backupLater;
  commit('Sauvegarde envoyée. Vérifie qu’elle est bien dans Fichiers.');
}
function later() {
  const d = parseDay(today()); d.setDate(d.getDate() + 7);
  data.backupLater = L.isoDate(d); commit();
}

function restore() {
  const picker = h('input', { type: 'file', accept: '.json,application/json' });
  picker.addEventListener('change', async () => {
    const file = picker.files[0];
    picker.remove();
    if (!file) return;
    if (file.size > 10_000_000) { toast('Ce fichier est trop gros pour une sauvegarde Tirelire.'); return; }
    const text = await file.text();
    const replaces = localStorage.getItem(STORE) !== null;
    formSheet({
      title: 'Restaurer la sauvegarde',
      fields: [
        { name: 'pass', label: 'Mot de passe de cette sauvegarde', type: 'password', autocomplete: 'current-password',
          hint: replaces ? 'Les données actuelles de Tirelire seront remplacées.' : undefined },
        !lock && { name: 'code', label: 'Ton nouveau code à 4 chiffres', type: 'code' },
        !lock && { name: 'again', label: 'Le code, encore une fois', type: 'code' },
      ].filter(Boolean),
      action: replaces ? 'Remplacer et restaurer' : 'Restaurer',
      async submit(v) {
        const keep = lock; // déjà ouverte : on garde le code actuel
        if (!keep) {
          const p = v.code === undefined ? 'Tirelire s’est verrouillée. Recommence.'
            : V.codeProblem(v.code) || (v.code !== v.again ? 'Les deux codes sont différents.' : '');
          if (p) return p;
        }
        try {
          const opened = await V.open(text, v.pass);
          if (!L.isValidData(opened.data)) return "Cette sauvegarde n'est pas lisible.";
          const using = keep || await V.newLock(v.code);
          const sealed = await V.seal(using, opened.data);
          await saving;
          localStorage.setItem(STORE, sealed); localStorage.removeItem(TRIES);
          enter({ lock: using, data: opened.data }); toast('Sauvegarde restaurée');
        } catch (e) {
          if (e instanceof V.WrongPassphrase) return 'Mot de passe incorrect, ou fichier abîmé.';
          if (e instanceof V.BadFile) return "Ce fichier n'est pas une sauvegarde Tirelire.";
          throw e;
        }
      },
    });
  });
  picker.hidden = true;
  document.body.append(picker); // iOS peut ignorer un champ hors de la page
  picker.addEventListener('cancel', () => picker.remove());
  picker.click();
}

function changeCode() {
  formSheet({
    title: 'Changer mon code',
    fields: [
      { name: 'old', label: 'Code actuel', type: 'code' },
      { name: 'next', label: 'Nouveau code à 4 chiffres', type: 'code' },
      { name: 'again', label: 'Nouveau code, encore une fois', type: 'code' },
    ],
    async submit(v) {
      const p = V.codeProblem(v.next) || (v.next !== v.again ? 'Les deux nouveaux codes sont différents.' : '');
      if (p) return p;
      await saving;
      try { await V.open(localStorage.getItem(STORE), v.old); }
      catch { return 'Le code actuel est incorrect.'; }
      const fresh = await V.newLock(v.next);
      if (!data) return 'Tirelire s’est verrouillée. Recommence.';
      lock = fresh;
      await save(); toast('Code changé');
    },
  });
}

function eraseAll() {
  formSheet({
    title: 'Tout effacer ?',
    fields: [{ name: 'word', label: 'Écris EFFACER pour confirmer', hint: 'Toutes tes données sur ce téléphone seront perdues.' }],
    action: 'Effacer définitivement',
    async submit(v) {
      if (v.word.toUpperCase() !== 'EFFACER') return 'Écris EFFACER en entier.';
      await saving;
      localStorage.removeItem(STORE); localStorage.removeItem(TRIES);
      lock = null; data = null; card.clear(); showLock();
    },
  });
}

// ---------- Verrouillage automatique ----------
tabs.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) { tab = b.dataset.tab; render(); }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); curtain.hidden = !data; return; }
  if (data && Date.now() - hiddenAt > HIDDEN_LOCK_MS) lockNow();
  curtain.hidden = true;
});
for (const ev of ['pointerdown', 'keydown']) {
  // En capture : si le délai est dépassé, on verrouille avant que le geste n'agisse.
  document.addEventListener(ev, (e) => {
    if (data && Date.now() - lastTouch > IDLE_LOCK_MS) { e.preventDefault(); e.stopPropagation(); lockNow(); }
    lastTouch = Date.now();
  }, true);
}
setInterval(() => {
  const now = Date.now();
  if (data && (now - lastTouch > IDLE_LOCK_MS || (document.hidden && now - hiddenAt > HIDDEN_LOCK_MS))) lockNow();
}, 5000);
// Un autre onglet a modifié le coffre : on verrouille ici pour ne pas écraser ses données.
window.addEventListener('storage', (e) => { if (e.key === STORE || e.key === null) { data ? lockNow() : showLock(); } });

navigator.serviceWorker?.register('sw.js').catch(() => {});
showLock();
