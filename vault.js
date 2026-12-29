// Coffre chiffré : PBKDF2-SHA256 pour dériver la clé, AES-256-GCM pour chiffrer.
// Ni le code, ni le mot de passe des sauvegardes, ni la clé ne sont enregistrés.
// Le code à 4 chiffres arrête quelqu'un qui prend le téléphone en main ; il ne résisterait pas
// à une copie du fichier. Les sauvegardes, qui sortent du téléphone, ont donc un vrai mot de passe.
export const ITERATIONS = 600_000;
export const MIN_LENGTH = 10;

const enc = new TextEncoder();
const dec = new TextDecoder();

const toB64 = (bytes) => {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s);
};
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function passphraseProblem(p) {
  if (p.length < MIN_LENGTH) return `Il faut au moins ${MIN_LENGTH} caractères.`;
  if (/^\d+$/.test(p)) return 'Des chiffres seuls sont trop faciles à deviner. Ajoute des mots.';
  if (new Set(p.toLowerCase()).size < 5) return 'Ce mot de passe est trop répétitif.';
  return '';
}

export function codeProblem(code) {
  if (!/^\d{4}$/.test(code)) return 'Il faut exactement 4 chiffres.';
  if (/^(\d)\1{3}$/.test(code) || '0123456789'.includes(code) || '9876543210'.includes(code)) {
    return 'Ce code est trop facile à deviner. Choisis-en un autre.';
  }
  return '';
}

/** Pause en ms après n codes faux de suite : rien jusqu'à 4, puis 30 s, 1 min, 2 min… jusqu'à 1 h. */
export const pauseAfter = (n) => (n < 5 ? 0 : Math.min(30_000 * 2 ** (n - 5), 3_600_000));

export async function deriveKey(passphrase, salt, iterations = ITERATIONS) {
  const base = await crypto.subtle.importKey(
    'raw', enc.encode(passphrase.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function newLock(passphrase) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { salt, iterations: ITERATIONS, key: await deriveKey(passphrase, salt) };
}

export async function seal(lock, data) {
  const iv = crypto.getRandomValues(new Uint8Array(12)); // nouveau à chaque enregistrement
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv }, lock.key, enc.encode(JSON.stringify(data)));
  return JSON.stringify({
    app: 'tirelire', v: 1, iterations: lock.iterations,
    salt: toB64(lock.salt), iv: toB64(iv), ct: toB64(ct),
  });
}

export class WrongPassphrase extends Error {}
export class BadFile extends Error {}

export async function open(text, passphrase) {
  let box, salt, iv, ct;
  try {
    box = JSON.parse(text);
    if (box.app !== 'tirelire' || box.v !== 1) throw 0;
    // Bornes : un fichier piégé ne doit ni affaiblir la clé ni bloquer le téléphone.
    if (!Number.isInteger(box.iterations) || box.iterations < ITERATIONS || box.iterations > 5_000_000) throw 0;
    salt = fromB64(box.salt); iv = fromB64(box.iv); ct = fromB64(box.ct);
    if (salt.length !== 16 || iv.length !== 12) throw 0;
  } catch { throw new BadFile('Fichier illisible'); }

  const lock = { salt, iterations: box.iterations, key: await deriveKey(passphrase, salt, box.iterations) };
  let plain;
  try { plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, lock.key, ct); }
  catch { throw new WrongPassphrase('Code ou mot de passe incorrect'); }
  return { lock, data: JSON.parse(dec.decode(plain)) };
}

/** Prépare une sauvegarde, puis la rouvre avec son mot de passe : un fichier qui ne se relit pas n'est jamais proposé. */
export async function makeBackup(data, password) {
  const text = await seal(await newLock(password), data);
  const again = await open(text, password);
  if (JSON.stringify(again.data) !== JSON.stringify(data)) throw new BadFile('Sauvegarde illisible');
  return text;
}
