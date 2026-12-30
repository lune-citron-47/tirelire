// Calculs purs. Tous les montants sont en centimes entiers.
export const CATEGORIES = [
  'Logement', 'Courses', 'Transports', 'Restos et sorties', 'Shopping', 'Beauté',
  'Santé', 'Loisirs', 'Abonnements', 'Autre',
];

/** Catégories proposées pour une dépense de tous les jours. */
export const DAILY_CATEGORIES = ['Courses', 'Restos et sorties', 'Shopping', 'Beauté', 'Transports', 'Santé', 'Loisirs', 'Autre'];

/** daily : budget mensuel actuel du quotidien, 0 tant qu'il n'est pas choisi. budgets : { 'AAAA-MM': centimes }, mois de chaque changement. */
export const emptyData = () => ({ transactions: [], budgets: {}, goals: [], subs: [], daily: 0, accounts: [] });

const pad = (n) => String(n).padStart(2, '0');
export const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const monthOf = (iso) => iso.slice(0, 7);

export function shiftMonth(ym, n) {
  const [y, m] = ym.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${pad((t % 12) + 1)}`;
}

/** « 1 234,56 » → 123456. Renvoie null si le montant est invalide ou nul. */
export function parseAmount(text) {
  const s = String(text).replace(/[\s\u00a0\u202f€]/g, '');
  const m = /^(\d{1,8})(?:[.,](\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const cents = Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0'));
  return cents > 0 ? cents : null;
}

const eur = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
export const money = (cents) => eur.format(cents / 100);
/** Comme money, sans les centimes quand le compte est rond. */
export const shortMoney = (cents) => (cents % 100 ? money(cents) : money(cents).replace(',00', ''));
export const amountInput = (cents) => (cents / 100).toFixed(2).replace('.', ',');

const sum = (list) => list.reduce((t, x) => t + x.amount, 0);

const newestFirst = (a, b) => b.date.localeCompare(a.date) || b.created - a.created;
const expensesOf = (data, ym) => data.transactions
  .filter((t) => t.type === 'expense' && monthOf(t.date) === ym).sort(newestFirst);

const budgetMonths = (data) => Object.keys(data.budgets || {}).filter((k) => /^\d{4}-\d{2}$/.test(k)).sort();

/** Budget d'un mois : changer de budget ne modifie pas les mois déjà passés. */
export function budgetFor(data, ym) {
  const months = budgetMonths(data);
  if (!months.length) return data.daily || 0;
  return data.budgets[months.filter((m) => m <= ym).at(-1) || months[0]];
}

/** Change le budget à partir du mois ym. */
export function setBudget(data, ym, cents) {
  if (data.daily && !budgetMonths(data).length) data.budgets[shiftMonth(ym, -1)] = data.daily;
  data.budgets[ym] = cents;
  data.daily = cents;
}

/** Où part l'argent : total par catégorie, le plus gros d'abord. */
export function byCategory(list) {
  const totals = new Map();
  for (const t of list) totals.set(t.category, (totals.get(t.category) || 0) + t.amount);
  return [...totals].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount);
}

/** Part du budget dépensée, de 0 à 1 (1 = tout est dépensé, ou dépassé). */
export const spentShare = (spent, budget) => (budget > 0 ? Math.min(1, spent / budget) : 0);

/** Jours restants dans le mois (aujourd'hui compris) et part par semaine, à l'euro inférieur. */
export function pace(left, today) {
  const [y, m, d] = today.split('-').map(Number);
  const last = new Date(y, m, 0).getDate(), days = last - d + 1;
  return { days, end: `${monthOf(today)}-${pad(last)}`, perWeek: Math.floor((left * 7) / days / 100) * 100 };
}

/** Le quotidien d'un mois. Les charges validées n'y comptent pas : elles ont leur propre écran. */
export function dailySummary(data, ym) {
  const list = expensesOf(data, ym).filter((t) => !t.charge);
  const spent = sum(list);
  return { list, spent, left: budgetFor(data, ym) - spent };
}
export const paidCharges = (data, ym) => expensesOf(data, ym).filter((t) => t.charge);

/** Échéance suivante, en gardant le jour d'origine (31 janv. → 28 févr. → 31 mars). */
export function nextDue(sub) {
  const ym = shiftMonth(monthOf(sub.next), sub.period === 'yearly' ? 12 : 1);
  const [y, m] = ym.split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  return `${ym}-${pad(Math.min(sub.day, last))}`;
}

export const monthlyCost = (subs) =>
  Math.round(subs.reduce((t, s) => t + (s.period === 'yearly' ? s.amount / 12 : s.amount), 0));

// data.subs contient ce qui revient : les charges, et les rentrées d'argent (income: true).
export const chargesOf = (data) => data.subs.filter((s) => !s.income);
export const incomesOf = (data) => data.subs.filter((s) => s.income);

/** Montant habituel saisi, sinon dernier montant validé. 0 : pas encore connu. */
export const usualAmount = (data, s) => s.amount || data.transactions.filter((t) => t.sub === s.id).sort(newestFirst)[0]?.amount || 0;
const withUsual = (data, subs) => subs.map((s) => ({ ...s, amount: usualAmount(data, s) }));
/** Moyenne par mois, avec les montants connus. */
const monthlyOf = (data, subs) => monthlyCost(withUsual(data, subs));
export const missingAmounts = (data, subs) => subs.filter((s) => !usualAmount(data, s)).length;

/** Un récurrent attend un mois, jamais un jour précis : la vraie date est donnée à la validation. */
export function dropDays(data) {
  const first = (iso) => `${monthOf(iso)}-01`;
  for (const s of data.subs) { s.next = first(s.next); s.day = 1; }
  for (const t of data.transactions) if (t.due) t.due = first(t.due);
}

/** Repart au propre : récurrents remis en attente, sans montant. Les lignes « A, B et C » sont séparées. */
export function clearRecurring(data, newId) {
  for (const t of data.transactions.filter((x) => x.sub).sort(newestFirst)) removeMove(data, t);
  data.subs = data.subs.flatMap((s) => {
    const names = s.name.includes(' et ') ? s.name.split(/, | et /).map((n) => n.trim()).filter(Boolean) : [s.name];
    return names.map((n, i) => ({ ...s, id: i ? newId() : s.id, name: n[0].toUpperCase() + n.slice(1), amount: 0 }));
  });
}

/** Les charges autour d'aujourd'hui. Une charge prévue reste « à payer » tant qu'elle n'est pas validée. */
export function chargesSummary(data, today) {
  const ym = monthOf(today);
  const sorted = chargesOf(data).sort((a, b) => a.next.localeCompare(b.next));
  const due = sorted.filter((s) => monthOf(s.next) <= ym);
  return { due, later: sorted.filter((s) => monthOf(s.next) > ym), toPay: sum(withUsual(data, due)), unknown: missingAmounts(data, due), paid: sum(paidCharges(data, ym)) };
}

/** Valide une échéance (montant et date réels), puis passe à la suivante. */
export function settle(data, sub, { id, created, amount, date }) {
  data.transactions.push({
    id, created, amount, date, note: sub.name, sub: sub.id, due: sub.next,
    ...(sub.income ? { type: 'income', category: '' } : { type: 'expense', charge: true, category: sub.category }),
  });
  sub.next = nextDue(sub);
}

/** Supprime un mouvement. Si c'était la dernière échéance validée, elle redevient à valider. */
export function removeMove(data, t) {
  data.transactions = data.transactions.filter((x) => x !== t);
  const sub = t.due && data.subs.find((s) => s.id === t.sub);
  if (sub && nextDue({ ...sub, next: t.due }) === sub.next) sub.next = t.due;
}

/** Charges et rentrées déjà passées, depuis le début du mois dernier. */
export const settledMoves = (data, today) => data.transactions
  .filter((t) => (t.charge || t.type === 'income') && t.date >= `${shiftMonth(monthOf(today), -1)}-01`).sort(newestFirst);

/**
 * Répartition de l'argent vraiment reçu : le dernier versement de chaque rentrée, s'il a moins de 35 jours.
 * Une paie attendue n'y entre jamais.
 */
export function splitIncome(data, today) {
  const received = incomesOf(data).reduce((total, s) => {
    const last = data.transactions
      .filter((t) => t.type === 'income' && t.sub === s.id && t.date <= today && daysUntil(today, t.date) < 35)
      .sort(newestFirst)[0];
    return total + (last ? last.amount : 0);
  }, 0);
  const charges = monthlyOf(data, chargesOf(data)), daily = data.daily || 0;
  return { received, charges, daily, left: received - charges - daily };
}

/**
 * Un mois habituel, pour aider à choisir un budget. C'est une estimation : elle ne dit pas que l'argent est arrivé.
 * suggested : ce qui reste après les charges, à la dizaine d'euros inférieure (null s'il manque la paie, les charges ou un montant).
 */
export function usualMonth(data) {
  const incomes = incomesOf(data), charges = chargesOf(data);
  if (!incomes.length || !charges.length || missingAmounts(data, data.subs)) return { suggested: null, room: null };
  const room = monthlyOf(data, incomes) - monthlyOf(data, charges);
  return { room, suggested: room >= 1000 ? Math.floor(room / 1000) * 1000 : null };
}

// data.accounts : les comptes d'épargne, au montant saisi à la main. Un PEA (pea: true) est compté à part.
// Un projet « réserve » une partie de cette épargne (goal.saved) : cet argent n'est jamais compté deux fois.
export const livretsOf = (data) => (data.accounts || []).filter((a) => !a.pea);
export function savingsSummary(data) {
  const available = sum(livretsOf(data)), reserved = data.goals.reduce((t, g) => t + g.saved, 0);
  return { available, reserved, free: available - reserved, pea: sum((data.accounts || []).filter((a) => a.pea)) };
}

/** Réserve (cents > 0) ou libère de l'argent pour un projet. account : le compte d'où l'argent entre ou sort vraiment. */
export function moveSaved(goal, cents, account, today) {
  goal.saved += cents;
  if (account) { account.amount += cents; account.updated = today; }
}

export const monthsBetween = (from, to) => {
  const n = (ym) => { const [y, m] = ym.split('-').map(Number); return y * 12 + m; };
  return n(to) - n(from);
};

/**
 * Où en est un projet. reached : mois d'arrivée au rythme prévu. need : montant par mois pour tenir la date,
 * à l'euro supérieur (null sans date, ou si la date est passée).
 */
export function goalPlan(goal, today) {
  const now = monthOf(today), remaining = Math.max(0, goal.target - goal.saved);
  const months = goal.by ? monthsBetween(now, goal.by) : 0;
  return {
    remaining,
    reached: remaining && goal.monthly ? shiftMonth(now, Math.ceil(remaining / goal.monthly)) : null,
    need: remaining && months > 0 ? Math.ceil(remaining / months / 100) * 100 : null,
    late: remaining > 0 && !!goal.by && months <= 0,
  };
}

/** Épargne dans n années, sans intérêts et sans rien retirer. Le PEA n'y entre pas : sa valeur bouge. */
export const project = (data, saving, years) => savingsSummary(data).available + saving * 12 * years;

/** Les 5 ans d'un PEA, comptés depuis le premier versement. */
export function peaFiveYears(opened, today) {
  const ym = shiftMonth(monthOf(opened), 60), [y, m] = ym.split('-').map(Number);
  const date = `${ym}-${pad(Math.min(Number(opened.slice(8)), new Date(y, m, 0).getDate()))}`;
  const months = monthsBetween(monthOf(today), ym) - (date.slice(8) < today.slice(8) ? 1 : 0);
  return { date, done: date <= today, years: Math.floor(months / 12), months: months % 12 };
}

export function daysUntil(iso, today) {
  const utc = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((utc(iso) - utc(today)) / 86_400_000);
}

/** Faut-il proposer une sauvegarde ? 30 jours après la dernière ; sans aucune, une semaine après la première opération notée. */
export function backupDue(data, today) {
  if (data.backupLater && data.backupLater > today) return false;
  if (data.backedUp) return daysUntil(today, data.backedUp) >= 30;
  return data.transactions.some((t) => t.created && daysUntil(today, isoDate(new Date(t.created))) >= 7);
}

/** Vérifie la forme des données avant de restaurer une sauvegarde. */
export function isValidData(d) {
  const cents = (n) => Number.isSafeInteger(n) && n >= 0;
  const date = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
  const str = (s) => typeof s === 'string';
  const ym = (s) => str(s) && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
  return !!d && (d.daily === undefined || cents(d.daily)) && Array.isArray(d.transactions) && Array.isArray(d.goals) && Array.isArray(d.subs)
    && !!d.budgets && typeof d.budgets === 'object' && Object.values(d.budgets).every(cents)
    && d.transactions.every((t) => str(t.id) && ['expense', 'income'].includes(t.type)
      && cents(t.amount) && date(t.date) && str(t.category) && str(t.note))
    && d.goals.every((g) => str(g.id) && str(g.name) && cents(g.target) && cents(g.saved)
      && (g.monthly === undefined || cents(g.monthly)) && (g.by === undefined || ym(g.by)))
    && (d.saving === undefined || cents(d.saving))
    && [d.backedUp, d.backupLater].every((x) => x === undefined || date(x))
    && (d.accounts === undefined || (Array.isArray(d.accounts) && d.accounts.every((a) => str(a.id) && str(a.name)
      && cents(a.amount) && date(a.updated) && (a.opened === undefined || date(a.opened)))))
    && d.subs.every((s) => str(s.id) && str(s.name) && cents(s.amount) && date(s.next)
      && Number.isInteger(s.day) && ['monthly', 'yearly'].includes(s.period) && str(s.category));
}
