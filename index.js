// =====================================================================
//  BOT DE L'AGENCE — accueil, distribution de vidéos, rappels, bilan
//  Tu n'as RIEN à modifier dans ce fichier : tout se règle avec les
//  "variables" (voir le guide README.md).
// =====================================================================

require('dotenv').config();
const {
  Client, GatewayIntentBits, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  ChannelType, PermissionFlagsBits, EmbedBuilder, MessageFlags, SlashCommandBuilder,
} = require('discord.js');
const cron = require('node-cron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { execFile } = require('node:child_process');
const ffmpegPath = require('ffmpeg-static');

// ---------- Réglages (lus depuis les variables) ----------
const cfg = {
  token: process.env.DISCORD_TOKEN,
  guildId: process.env.GUILD_ID,
  adminRoleId: process.env.ADMIN_ROLE_ID,
  vaRoleId: process.env.VA_ROLE_ID,
  stockChannelId: process.env.STOCK_CHANNEL_ID,
  postingChannelId: process.env.POSTING_CHANNEL_ID,
  logChannelId: process.env.LOG_CHANNEL_ID,
  accueilCategoryId: process.env.ACCUEIL_CATEGORY_ID || null,
  heureRappel: process.env.HEURE_RAPPEL || '10:00',
  heureBilan: process.env.HEURE_BILAN || '23:00',
  fuseau: process.env.FUSEAU || 'Europe/Paris',
  alerteStock: parseInt(process.env.ALERTE_STOCK || '5', 10),
  shortioKey: process.env.SHORTIO_API_KEY,
  shortioDomain: process.env.SHORTIO_DOMAIN,
  statsChannelId: process.env.STATS_CHANNEL_ID || null,
  nomModele: (process.env.NOM_MODELE || '').trim(),
  lienDestination: process.env.LIEN_DESTINATION,
  googleApiKey: process.env.GOOGLE_API_KEY,
  driveDossierId: idDossierDrive(process.env.GDRIVE_DOSSIER),
};

// Accepte le lien du dossier Google Drive ou directement son identifiant
function idDossierDrive(valeur) {
  if (!valeur) return null;
  return valeur.match(/folders\/([\w-]+)/)?.[1] || valeur.match(/[?&]id=([\w-]+)/)?.[1] || valeur.trim();
}

const obligatoires = ['token', 'guildId', 'adminRoleId', 'vaRoleId', 'stockChannelId', 'postingChannelId', 'logChannelId'];
const manquants = obligatoires.filter((k) => !cfg[k]);
if (manquants.length) {
  console.error('❌ Variables manquantes : ' + manquants.join(', ') + ' — voir le guide README.md');
  process.exit(1);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

// ---------- Statistiques du jour (remises à zéro après le bilan) ----------
const statsDuJour = new Map(); // id du VA -> nombre de vidéos prises
const anticlic = new Map();    // id -> moment du dernier clic (anti double-clic)

// ---------- Verrou : évite que 2 VA reçoivent la même vidéo ----------
let file = Promise.resolve();
function avecVerrou(fn) {
  const p = file.then(fn, fn);
  file = p.catch(() => {});
  return p;
}

// ---------- Outils ----------
function estAdmin(member) {
  return member.roles.cache.has(cfg.adminRoleId) || member.permissions.has(PermissionFlagsBits.Administrator);
}
function estVA(member) {
  return member.roles.cache.has(cfg.vaRoleId) || estAdmin(member);
}
async function log(texte) {
  try {
    const ch = await client.channels.fetch(cfg.logChannelId);
    await ch.send({ content: texte, allowedMentions: { parse: ['roles'] } });
  } catch (e) { console.error('Log impossible :', e.message); }
}

// Une vidéo du stock = un message avec une pièce jointe OU un lien http(s).
// Un lien de DOSSIER Google Drive donne toutes les vidéos du dossier, une par une.
// La légende, c'est le texte du message (sans le lien).
const REGEX_LIEN = /<?(https?:\/\/[^\s<>]+)>?/i;
const REGEX_DOSSIER = /drive\.google\.com\/(?:drive\/(?:u\/\d+\/)?folders\/|(?:embedded)?folderview\?(?:\S*&)?id=)([\w-]+)/;
// Chaque vidéo à distribuer est décrite par : cle (identifiant unique), url (à télécharger),
// lienVA (bouton de secours), estLien (si le téléchargement échoue, elle est remise dans le stock),
// legende, origine (pour #bot-admin), prendre(nomVA), remettre() et apresErreur (texte pour #bot-admin).
function sourceVideo(msg) {
  const fichier = msg.attachments.first();
  if (fichier) return { url: fichier.url, lienVA: fichier.url, estLien: false, legende: msg.content };
  const m = msg.content.match(REGEX_LIEN);
  if (!m) return null;
  const legende = msg.content.replace(m[0], '').replace(/\n{3,}/g, '\n\n').trim();
  const dossier = m[1].match(REGEX_DOSSIER)?.[1];
  if (dossier) return { dossier, legende };
  return { url: m[1], lienVA: m[1], estLien: true, legende };
}

// Vidéos postées dans #videos-stock et pas encore distribuées (sans ✅ du bot), de la plus ancienne à la plus récente
async function videosDiscord() {
  const ch = await client.channels.fetch(cfg.stockChannelId);
  const messages = [];
  let before;
  for (let i = 0; i < 10; i++) { // jusqu'à 1000 messages
    const lot = await ch.messages.fetch({ limit: 100, before });
    if (lot.size === 0) break;
    for (const m of lot.values()) {
      if (!sourceVideo(m)) continue;
      const dejaPrise = m.reactions.cache.get('✅')?.me;
      if (!dejaPrise) messages.push(m);
    }
    before = lot.last().id;
  }
  messages.sort((a, b) => a.createdTimestamp - b.createdTimestamp);
  const listes = await Promise.all(messages.map((m) => {
    const source = sourceVideo(m);
    if (source.dossier) return videosDuDossier(source.dossier, { legende: source.legende, lienMessage: m.url });
    return [{
      ...source,
      cle: m.id,
      origine: m.url,
      prendre: () => m.react('✅'), // marque la vidéo comme distribuée
      remettre: async () => { await m.reactions.resolve('✅')?.users.remove(); },
    }];
  }));
  return listes.flat();
}

// ---------- Dossier Google Drive (facultatif, via l'API officielle) ----------
// Les vidéos du dossier déjà données sont notées dans ce fichier, pour ne jamais les redonner
const FICHIER_DRIVE = path.join(__dirname, 'donnees', 'drive-distribuees.json');
const driveDistribuees = chargerDriveDistribuees(); // id du fichier Drive -> { nom, va, date }

function chargerDriveDistribuees() {
  try {
    return JSON.parse(fs.readFileSync(FICHIER_DRIVE, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return {};
    // Surtout ne pas repartir de zéro : toutes les vidéos seraient redonnées
    console.error(`❌ Le fichier ${FICHIER_DRIVE} est illisible (${e.message}). Corrige-le ou supprime-le.`);
    process.exit(1);
  }
}

async function sauverDriveDistribuees() {
  await fs.promises.mkdir(path.dirname(FICHIER_DRIVE), { recursive: true });
  const temporaire = FICHIER_DRIVE + '.tmp'; // écrit à côté puis remplace : jamais de fichier à moitié écrit
  await fs.promises.writeFile(temporaire, JSON.stringify(driveDistribuees, null, 2));
  await fs.promises.rename(temporaire, FICHIER_DRIVE);
}

const EXTENSIONS_VIDEO = /\.(mp4|mov|m4v|webm|mkv|avi|3gp|mpe?g|wmv)$/i;

function decoderHtml(texte) {
  return texte.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

// Liste les vidéos d'un dossier Drive partagé à « Tous les utilisateurs disposant du lien ».
// Avec GOOGLE_API_KEY : API officielle. Sans clé : lecture de la page publique du dossier.
async function listerDossier(dossierId) {
  if (cfg.googleApiKey) return listerDossierApi(dossierId);
  const r = await fetch(`https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(dossierId)}`);
  const html = r.ok ? await r.text() : '';
  if (!html.includes('flip-entries')) throw new Error(`dossier introuvable ou non partagé (réponse ${r.status})`);
  return [...html.matchAll(/<div class="flip-entry" id="entry-([\w-]+)"[\s\S]*?<div class="flip-entry-title">([^<]*)</g)]
    .map((m) => ({ id: m[1], name: decoderHtml(m[2]).trim(), description: '' }))
    .filter((f) => EXTENSIONS_VIDEO.test(f.name)); // les sous-dossiers et les images sont ignorés
}

// Vidéos d'un dossier Drive pas encore données (ni mises de côté)
const dernieresAlertesDrive = new Map(); // id du dossier -> moment de la dernière alerte
async function videosDuDossier(dossierId, { legende = '', lienMessage = null } = {}) {
  let fichiers;
  try {
    fichiers = await listerDossier(dossierId);
  } catch (e) {
    console.error('Google Drive :', e.message);
    if (Date.now() - (dernieresAlertesDrive.get(dossierId) || 0) > 3_600_000) { // au plus une alerte par heure
      dernieresAlertesDrive.set(dossierId, Date.now());
      await log(`⚠️ Dossier Google Drive inaccessible (${e.message})${lienMessage ? ` : ${lienMessage}` : ''}. Vérifie qu’il est partagé à « Tous les utilisateurs disposant du lien ».`);
    }
    return [];
  }
  return fichiers.filter((f) => !driveDistribuees[f.id]).map((f) => {
    const page = `https://drive.google.com/file/d/${f.id}/view`;
    return {
      cle: `drive:${f.id}`,
      url: cfg.googleApiKey
        ? `https://www.googleapis.com/drive/v3/files/${f.id}?alt=media&supportsAllDrives=true&key=${encodeURIComponent(cfg.googleApiKey)}`
        : page,
      lienVA: page,
      estLien: true,
      legende: (f.description || '').trim() || legende,
      origine: `📁 « ${f.name} » (<${page}>)${lienMessage ? `, dossier posté ici : ${lienMessage}` : ''}`,
      apresErreur: 'Elle est mise de côté et ne sera plus proposée.',
      prendre: (nomVA) => {
        driveDistribuees[f.id] = { nom: f.name, va: nomVA, date: new Date().toISOString() };
        return sauverDriveDistribuees();
      },
      // Vidéo illisible : on la met de côté pour qu'elle ne bloque pas les suivantes
      remettre: () => {
        driveDistribuees[f.id] = { nom: f.name, erreur: true, date: new Date().toISOString() };
        return sauverDriveDistribuees();
      },
    };
  });
}

// Liste les fichiers vidéo d'un dossier avec l'API officielle, du plus ancien au plus récent
async function listerDossierApi(dossierId) {
  const fichiers = [];
  let pageToken;
  do {
    const u = new URL('https://www.googleapis.com/drive/v3/files');
    u.searchParams.set('q', `'${dossierId}' in parents and trashed = false and mimeType contains 'video/'`);
    u.searchParams.set('fields', 'nextPageToken, files(id, name, description)');
    u.searchParams.set('orderBy', 'createdTime');
    u.searchParams.set('pageSize', '1000');
    u.searchParams.set('supportsAllDrives', 'true');
    u.searchParams.set('includeItemsFromAllDrives', 'true');
    u.searchParams.set('key', cfg.googleApiKey);
    if (pageToken) u.searchParams.set('pageToken', pageToken);
    const r = await fetch(u);
    if (!r.ok) {
      const detail = (await r.json().catch(() => ({}))).error?.message || '';
      throw new Error(`Google Drive a répondu ${r.status}${detail ? ` : ${detail}` : ''}`);
    }
    const d = await r.json();
    fichiers.push(...d.files);
    pageToken = d.nextPageToken;
  } while (pageToken);
  return fichiers;
}

// Toutes les vidéos à distribuer : d'abord celles de #videos-stock (fichiers, liens, dossiers),
// puis celles du dossier GDRIVE_DOSSIER (facultatif). Une même vidéo n'apparaît qu'une fois.
async function videosDisponibles() {
  const [discord, drive] = await Promise.all([
    videosDiscord(),
    cfg.driveDossierId ? videosDuDossier(cfg.driveDossierId) : [],
  ]);
  const vues = new Set();
  return [...discord, ...drive].filter((v) => !vues.has(v.cle) && vues.add(v.cle));
}

// ---------- Lien Short.io personnel de chaque VA (un par VA et par marché, toujours le même) ----------
const FICHIER_LIENS = path.join(__dirname, 'donnees', 'liens-va.json');
const liensVA = chargerLiensVA(); // "idDiscord:MARCHÉ" -> { lien, nom, date }

function chargerLiensVA() {
  try {
    return JSON.parse(fs.readFileSync(FICHIER_LIENS, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return {};
    console.error(`❌ Le fichier ${FICHIER_LIENS} est illisible (${e.message}). Corrige-le ou supprime-le.`);
    process.exit(1);
  }
}

async function sauverLiensVA() {
  await fs.promises.mkdir(path.dirname(FICHIER_LIENS), { recursive: true });
  const temporaire = FICHIER_LIENS + '.tmp';
  await fs.promises.writeFile(temporaire, JSON.stringify(liensVA, null, 2));
  await fs.promises.rename(temporaire, FICHIER_LIENS);
}

// Renvoie { lien, nouveau } : le lien déjà attribué au VA, sinon en crée un.
// Si son lien a été supprimé dans Short.io, un nouveau est créé (sinon le VA recevrait un lien mort).
// Deux demandes en même temps pour le même VA (double clic, vidéo + bouton tracking) partagent
// la même réponse : jamais deux liens pour un même VA et un même marché.
const liensEnCours = new Map(); // "idDiscord:MARCHÉ" -> demande en cours
function lienDuVA(member, marche) {
  const cle = `${member.id}:${marche}`;
  if (!liensEnCours.has(cle)) {
    liensEnCours.set(cle, obtenirLienDuVA(member, marche, cle).finally(() => liensEnCours.delete(cle)));
  }
  return liensEnCours.get(cle);
}

async function obtenirLienDuVA(member, marche, cle) {
  if (liensVA[cle]) {
    const ancien = liensVA[cle].lien;
    if ((await lienExiste(ancien)) !== false) return { lien: ancien, nouveau: false };
    idsShortio.delete(ancien);
    await log(`🔁 Le lien Short.io de ${member} (${marche}) n’existe plus dans Short.io (${ancien}) : un nouveau lien va être créé. Ses anciens clics sont perdus.`);
  }
  // Avec NOM_MODELE : titre « Maeva Johnson — VA — FR » dans Short.io, et lien « domaine/maeva-johnson-k3x9 »,
  // sauf si le domaine porte déjà son nom (maevajohnson.s.gy) : le lien reste alors court (maevajohnson.s.gy/k3x9).
  // Le nom du VA n'apparaît jamais dans le lien lui-même (les fans le voient).
  const titre = cfg.nomModele ? `${cfg.nomModele} — ${member.displayName} — ${marche}` : `${member.displayName} — ${marche}`;
  const lien = await creerLienShortio(titre, prefixeDesLiens());
  if (!lien) return { lien: null, nouveau: false };
  liensVA[cle] = { lien, nom: member.displayName, date: new Date().toISOString() };
  await sauverLiensVA();
  return { lien, nouveau: true };
}

// « Maeva Johnson » -> « maeva-johnson » (sans accents ni espaces, pour la fin du lien)
function slugifier(texte) {
  return texte.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
}

// Début de la fin du lien : le nom de la modèle, sauf s'il est déjà dans le domaine
function prefixeDesLiens() {
  if (!cfg.nomModele) return '';
  const slug = slugifier(cfg.nomModele);
  const domaine = (cfg.shortioDomain || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return domaine.includes(slug.replace(/-/g, '')) ? '' : slug;
}

// Petit code unique au hasard (sans 0/o, 1/l/i, faciles à confondre)
function codeAuHasard(longueur = 4) {
  const lettres = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from({ length: longueur }, () => lettres[Math.floor(Math.random() * lettres.length)]).join('');
}

// Crée un lien de suivi Short.io (facultatif). Avec un préfixe, la fin du lien est « préfixe-code ».
async function creerLienShortio(titre, prefixe = '') {
  if (!cfg.shortioKey || !cfg.shortioDomain || !cfg.lienDestination) return null;
  for (let essai = 0; essai < 5; essai++) {
    const corps = { domain: cfg.shortioDomain, originalURL: cfg.lienDestination, title: titre, allowDuplicates: true };
    if (prefixe) corps.path = `${prefixe}-${codeAuHasard()}`;
    try {
      const r = await fetch('https://api.short.io/links', {
        method: 'POST',
        headers: { authorization: cfg.shortioKey, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(corps),
      });
      if (r.ok) return (await r.json()).shortURL || null;
      const texte = await r.text();
      if (prefixe && (r.status === 409 || /exist/i.test(texte))) continue; // ce code est déjà pris : on en tire un autre
      console.error('Short.io erreur', r.status, texte);
      return null;
    } catch (e) { console.error('Short.io :', e.message); return null; }
  }
  console.error('Short.io : impossible de trouver une fin de lien libre');
  return null;
}

// ---------- Statistiques de clics Short.io (bilan dans #daily-stat et commande /stats) ----------
// API officielle : GET https://api-v2.short.io/statistics/link/{id} renvoie totalClicks (tous les clics)
// et humanClicks (clics humains). Clics de bots = totalClicks − humanClicks.
const idsShortio = new Map(); // lien court -> identifiant Short.io du lien
const SEUIL_BOTS = 5;         // ⚠️ si au moins 5 clics de bots ET autant ou plus de bots que d'humains

async function appelShortio(url) {
  const r = await fetch(url, { headers: { authorization: cfg.shortioKey, accept: 'application/json' } });
  if (!r.ok) throw Object.assign(new Error(`Short.io a répondu ${r.status}`), { status: r.status });
  return r.json();
}

async function idDuLien(lien) {
  if (idsShortio.has(lien)) return idsShortio.get(lien);
  const u = new URL(lien);
  const d = await appelShortio(`https://api.short.io/links/expand?domain=${encodeURIComponent(u.hostname)}&path=${encodeURIComponent(u.pathname.slice(1))}`);
  if (!d.idString) throw Object.assign(new Error('lien introuvable dans Short.io'), { status: 404 });
  idsShortio.set(lien, d.idString);
  return d.idString;
}

// true si le lien existe dans Short.io, false s'il a été supprimé, null si on ne sait pas (Short.io injoignable)
async function lienExiste(lien) {
  idsShortio.delete(lien); // on redemande toujours à Short.io
  try { await idDuLien(lien); return true; } catch (e) { return e.status === 404 ? false : null; }
}

// periode : 'today' (aujourd'hui, dans le fuseau du bot) ou 'total' (depuis la création du lien)
async function clicsDuLien(lien, periode) {
  const id = await idDuLien(lien);
  const d = await appelShortio(`https://api-v2.short.io/statistics/link/${encodeURIComponent(id)}?period=${periode}&tz=${encodeURIComponent(cfg.fuseau)}`);
  const total = Number(d.totalClicks) || 0;
  const humains = Math.min(Number(d.humanClicks) || 0, total);
  return { total, humains, bots: total - humains };
}

function beaucoupDeBots({ humains, bots }) {
  return bots >= SEUIL_BOTS && bots >= humains;
}

// Découpe un long texte en messages de moins de 2000 caractères (limite de Discord)
function decouperMessage(texte, max = 1900) {
  const morceaux = [];
  let courant = '';
  for (const ligne of texte.split('\n')) {
    if (courant && (courant + '\n' + ligne).length > max) { morceaux.push(courant); courant = ligne; }
    else courant = courant ? `${courant}\n${ligne}` : ligne;
  }
  if (courant) morceaux.push(courant);
  return morceaux;
}

async function bilanClics() {
  const titre = `📈 **Clics des VA — ${dateDuJour()}**`;
  if (!cfg.shortioKey) return `${titre}\n⚠️ Short.io n’est pas configuré (SHORTIO_API_KEY vide dans .env).`;
  const entrees = Object.entries(liensVA);
  if (!entrees.length) return `${titre}\n_Aucun VA n’a encore de lien personnel : il est créé la première fois qu’il clique sur « Je veux poster »._`;

  const resultats = [];
  for (const [cle, info] of entrees) { // un lien après l'autre, pour ne pas surcharger l'API
    const marche = cle.split(':')[1] || '?';
    try {
      const jour = await clicsDuLien(info.lien, 'today');
      const depuis = await clicsDuLien(info.lien, 'total');
      // Le total de Short.io a parfois quelques heures de retard : il ne peut pas être plus petit que le jour
      depuis.total = Math.max(depuis.total, jour.total);
      depuis.humains = Math.max(depuis.humains, jour.humains);
      depuis.bots = Math.max(depuis.total - depuis.humains, 0);
      resultats.push({ nom: info.nom, marche, jour, depuis });
    } catch (e) {
      console.error(`Statistiques Short.io (${info.lien}) :`, e.message);
      if (e.status === 404) idsShortio.delete(info.lien);
      const erreur = e.status === 404
        ? 'son lien a été supprimé dans Short.io, un nouveau sera créé à son prochain « Je veux poster »'
        : `statistiques indisponibles (${e.message})`;
      resultats.push({ nom: info.nom, marche, erreur });
    }
  }

  const ok = resultats.filter((r) => !r.erreur)
    .sort((a, b) => b.jour.humains - a.jour.humains || b.depuis.humains - a.depuis.humains);
  const lignes = ok.map((r, i) => {
    const { jour: j, depuis: d } = r;
    const alerte = beaucoupDeBots(j) || beaucoupDeBots(d) ? ' ⚠️' : '';
    return `${i + 1}. **${r.nom} (${r.marche})** : ${j.humains} clics humains · ${j.bots} clics de bots · ${j.total} au total` +
      ` — _depuis la création : ${d.humains} humains · ${d.bots} bots · ${d.total} au total_${alerte}`;
  });
  for (const r of resultats.filter((x) => x.erreur)) {
    lignes.push(`❓ **${r.nom} (${r.marche})** : ${r.erreur}`);
  }
  const notes = ['', '_Clics de bots = clics totaux − clics humains, d’après Short.io. Le total « depuis la création » peut avoir quelques heures de retard._'];
  if (lignes.some((l) => l.endsWith('⚠️'))) {
    notes.push('⚠️ _= au moins ' + SEUIL_BOTS + ' clics de bots et autant ou plus que de clics humains (lien repris par des robots ou faux trafic ?)._');
  }
  return [titre, ...lignes, ...notes].join('\n');
}

async function posterBilanClics() {
  if (!cfg.statsChannelId) return;
  const ch = await client.channels.fetch(cfg.statsChannelId);
  for (const morceau of decouperMessage(await bilanClics())) await ch.send({ content: morceau, allowedMentions: { parse: [] } });
}

// ---------- Nettoyage des vidéos (métadonnées + petites variations invisibles) ----------
const TAILLE_MAX = 9.5 * 1024 * 1024; // Discord refuse les fichiers de plus de 10 Mo envoyés par un bot
const ESSAIS = [                       // du plus beau au plus compressé
  { crf: 20, largeurMax: null },
  { crf: 23, largeurMax: 1080 },
  { crf: 28, largeurMax: 720 },
  { crf: 32, largeurMax: 540 },
];

function hasard(min, max) {
  return min + Math.random() * (max - min);
}

function lancerFfmpeg(args) {
  return new Promise((resolve, reject) => {
    execFile(ffmpegPath, args, { timeout: 180_000, maxBuffer: 10 * 1024 * 1024 }, (err, _sortie, erreurs) => {
      if (err) reject(new Error((erreurs || '').trim() || err.message));
      else resolve();
    });
  });
}

// ---------- Téléchargement (pièce jointe, lien direct, Google Drive, Dropbox) ----------
const TELECHARGEMENT_MAX = 500 * 1024 * 1024; // au-delà, on refuse pour ne pas bloquer le bot

// Transforme les liens de partage Google Drive / Dropbox en liens de téléchargement direct
function lienDirect(url) {
  let u;
  try { u = new URL(url); } catch { return url; }
  if (u.hostname === 'drive.google.com' || u.hostname === 'docs.google.com') {
    const id = u.pathname.match(/\/d\/([\w-]+)/)?.[1] || u.searchParams.get('id');
    if (id) return `https://drive.usercontent.google.com/download?id=${id}&export=download`;
  }
  if (u.hostname === 'dropbox.com' || u.hostname.endsWith('.dropbox.com')) {
    u.searchParams.set('dl', '1');
    return u.toString();
  }
  return url;
}

function estPageWeb(r) {
  return (r.headers.get('content-type') || '').startsWith('text/');
}

// Google Drive : pour les gros fichiers, Drive affiche d'abord une page « Impossible de rechercher
// des virus » avec un bouton. On lit le formulaire de ce bouton pour obtenir le vrai fichier.
async function passerConfirmationDrive(r) {
  if (!r.ok || !estPageWeb(r) || !new URL(r.url).hostname.endsWith('google.com')) return r;
  const html = await r.text();
  const formulaire = (html.match(/<form[^>]*>/g) || []).find((b) => b.includes('download-form'));
  const action = formulaire?.match(/action="([^"]+)"/)?.[1];
  if (!action) throw new Error('fichier Google Drive non partagé ou introuvable');
  const cible = new URL(action.replace(/&amp;/g, '&'));
  for (const balise of html.match(/<input[^>]*type="hidden"[^>]*>/g) || []) {
    const nom = balise.match(/name="([^"]*)"/)?.[1];
    const valeur = balise.match(/value="([^"]*)"/)?.[1] ?? '';
    if (nom) cible.searchParams.set(nom, valeur.replace(/&amp;/g, '&'));
  }
  return fetch(cible);
}

// Vérifie avec ffmpeg que le fichier contient bien une piste vidéo (et pas une simple image)
function estUneVideo(fichier) {
  return new Promise((resolve) => {
    execFile(ffmpegPath, ['-hide_banner', '-i', fichier], (_err, _sortie, infos = '') => {
      const format = infos.match(/Input #0, (.*?), from /)?.[1] || '';
      resolve(/Stream #0:\d+.*: Video:/.test(infos) && !/image2|_pipe/.test(format));
    });
  });
}

// Télécharge `url` dans `fichier`. Lève une erreur (en français) si ce n'est pas une vidéo valide.
async function telecharger(url, fichier) {
  if (/drive\.google\.com\/(drive\/(u\/\d+\/)?folders\/|folderview)/.test(url)) {
    throw new Error('c’est un lien de DOSSIER Google Drive : mets le lien d’une seule vidéo');
  }
  const r =await passerConfirmationDrive(await fetch(lienDirect(url)));
  if (!r.ok) throw new Error(`le serveur a répondu ${r.status}`);
  if (estPageWeb(r)) throw new Error('le lien mène à une page web, pas à une vidéo (fichier non partagé ?)');
  if (Number(r.headers.get('content-length') || 0) > TELECHARGEMENT_MAX) throw new Error('fichier de plus de 500 Mo');

  let total = 0;
  const limite = new Transform({
    transform(morceau, _enc, suite) {
      total += morceau.length;
      if (total > TELECHARGEMENT_MAX) suite(new Error('fichier de plus de 500 Mo'));
      else suite(null, morceau);
    },
  });
  await pipeline(Readable.fromWeb(r.body), limite, fs.createWriteStream(fichier));
  if (!(await estUneVideo(fichier))) throw new Error('le fichier téléchargé n’est pas une vidéo');
}

// Nettoie la vidéo `entree` et renvoie le chemin du fichier prêt à envoyer (dans `dossier`),
// ou null si elle reste trop lourde. Lève une erreur si ffmpeg échoue.
async function nettoyerFichier(entree, dossier) {
  // Variations tirées au hasard : chaque copie distribuée est unique
  const rognage = 2 * Math.floor(hasard(2, 9));            // 4 à 16 pixels, nombre pair
  const x = 2 * Math.floor(Math.random() * (rognage / 2 + 1)); // position du rognage
  const y = 2 * Math.floor(Math.random() * (rognage / 2 + 1));
  const luminosite = hasard(-0.02, 0.02).toFixed(3);
  const saturation = hasard(0.97, 1.03).toFixed(3);

  for (const [i, essai] of ESSAIS.entries()) {
    const sortie = path.join(dossier, `nettoyee-${i}.mp4`);
    const largeur = essai.largeurMax ? `min(${essai.largeurMax},trunc(iw/2)*2)` : 'trunc(iw/2)*2';
    await lancerFfmpeg([
      '-hide_banner', '-loglevel', 'error', '-y', '-i', entree,
      '-map', '0:v:0', '-map', '0:a:0?',
      '-map_metadata', '-1', '-map_chapters', '-1',
      '-vf', `crop=iw-${rognage}:ih-${rognage}:${x}:${y},scale='${largeur}':-2,eq=brightness=${luminosite}:saturation=${saturation},setsar=1`,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(essai.crf), '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k',
      '-fflags', '+bitexact', '-flags:v', '+bitexact', '-flags:a', '+bitexact',
      '-metadata', 'title=', '-metadata', 'comment=', '-metadata', 'encoder=',
      '-movflags', '+faststart',
      sortie,
    ]);
    const { size } = await fs.promises.stat(sortie);
    if (size <= TAILLE_MAX) return sortie;
    await fs.promises.rm(sortie, { force: true });
  }
  return null;
}

function dateDuJour() {
  return new Date().toLocaleDateString('fr-FR', { timeZone: cfg.fuseau });
}

// ---------- Bilan quotidien ----------
async function envoyerBilan(remiseAZero) {
  const guild = await client.guilds.fetch(cfg.guildId);
  await guild.members.fetch();
  const roleVA = await guild.roles.fetch(cfg.vaRoleId);
  const lignes = [];
  const sansVideo = [];
  for (const membre of roleVA.members.values()) {
    const n = statsDuJour.get(membre.id) || 0;
    if (n > 0) lignes.push(`• ${membre.displayName} : **${n}** vidéo(s)`);
    else sansVideo.push(membre.displayName);
  }
  const stock = (await videosDisponibles()).length;
  const texte =
    `📊 **Bilan du ${dateDuJour()}**\n` +
    (lignes.length ? lignes.join('\n') : '_Aucune vidéo prise aujourd’hui._') +
    (sansVideo.length ? `\n\n😴 **Rien pris aujourd’hui :** ${sansVideo.join(', ')}` : '') +
    `\n\n📦 Vidéos restantes en stock : **${stock}**`;
  if (remiseAZero) statsDuJour.clear();
  return texte;
}

// ---------- Démarrage ----------
client.once('clientReady', async () => {
  console.log(`✅ Bot connecté en tant que ${client.user.tag}`);
  const guild = await client.guilds.fetch(cfg.guildId);

  const commandes = [
    new SlashCommandBuilder().setName('installer-accueil')
      .setDescription('Poste le message de bienvenue avec le bouton (dans ce salon)')
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('installer-posting')
      .setDescription('Poste le bouton « Je veux poster » (dans ce salon)')
      .addStringOption((o) => o.setName('marche').setDescription('Ex : FR, US, ES').setRequired(true))
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('installer-tracking')
      .setDescription('Poste le bouton « Reçois mon lien tracking » (dans ce salon)')
      .addStringOption((o) => o.setName('marche').setDescription('Ex : FR, US, ES').setRequired(true))
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('stock')
      .setDescription('Combien de vidéos restent à distribuer')
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('bilan')
      .setDescription('Voir le bilan des VA aujourd’hui')
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('stats')
      .setDescription('Voir les clics Short.io de chaque VA (aujourd’hui et depuis la création)')
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  ].map((c) => c.toJSON());
  await guild.commands.set(commandes);
  console.log('✅ Commandes installées');

  // Rappel quotidien aux VA
  const [hR, mR] = cfg.heureRappel.split(':');
  cron.schedule(`${parseInt(mR, 10)} ${parseInt(hR, 10)} * * *`, async () => {
    try {
      const ch = await client.channels.fetch(cfg.postingChannelId);
      await ch.send({
        content: `<@&${cfg.vaRoleId}> ⏰ **Rappel du jour** : pensez à faire vos publications ! Cliquez sur **Je veux poster** pour recevoir votre vidéo.`,
        allowedMentions: { roles: [cfg.vaRoleId] },
      });
    } catch (e) { console.error('Rappel :', e.message); }
  }, { timezone: cfg.fuseau });

  // Bilan quotidien dans le salon admin
  const [hB, mB] = cfg.heureBilan.split(':');
  cron.schedule(`${parseInt(mB, 10)} ${parseInt(hB, 10)} * * *`, async () => {
    try { await log(await envoyerBilan(true)); } catch (e) { console.error('Bilan :', e.message); }
  }, { timezone: cfg.fuseau });

  // Bilan des clics Short.io dans #daily-stat, à la même heure
  if (cfg.statsChannelId) {
    cron.schedule(`${parseInt(mB, 10)} ${parseInt(hB, 10)} * * *`, async () => {
      try { await posterBilanClics(); } catch (e) { console.error('Bilan des clics :', e.message); }
    }, { timezone: cfg.fuseau });
    console.log(`📈 Bilan des clics Short.io à ${cfg.heureBilan} dans le salon STATS_CHANNEL_ID`);
  } else {
    console.log('ℹ️ STATS_CHANNEL_ID vide : pas de bilan automatique des clics (la commande /stats marche quand même)');
  }

  console.log(`⏰ Rappel à ${cfg.heureRappel}, bilan à ${cfg.heureBilan} (${cfg.fuseau})`);
  console.log(ffmpegPath && fs.existsSync(ffmpegPath)
    ? '🧼 ffmpeg prêt : les vidéos seront nettoyées'
    : '⚠️ ffmpeg introuvable : les vidéos seront envoyées sans nettoyage');

  if (cfg.driveDossierId) {
    try {
      const restantes = (await listerDossier(cfg.driveDossierId)).filter((f) => !driveDistribuees[f.id]);
      console.log(`📁 Google Drive : ${restantes.length} vidéo(s) du dossier GDRIVE_DOSSIER à distribuer`);
    } catch (e) {
      console.error(`⚠️ Google Drive inaccessible : ${e.message}`);
    }
  }
});

// ---------- Commandes et boutons ----------
client.on('interactionCreate', async (interaction) => {
  try {
    // ===== Commandes admin =====
    if (interaction.isChatInputCommand()) {
      const nom = interaction.commandName;

      if (nom === 'installer-accueil') {
        const bouton = new ButtonBuilder().setCustomId('accueil_start').setLabel('Je commence').setEmoji('👋').setStyle(ButtonStyle.Primary);
        await interaction.channel.send({
          embeds: [new EmbedBuilder().setColor(0x5865f2).setTitle('Bienvenue dans l’agence 👋')
            .setDescription('Clique sur le bouton ci-dessous : un **salon privé** va être créé rien que pour toi, où un admin t’expliquera la suite.')],
          components: [new ActionRowBuilder().addComponents(bouton)],
        });
        return interaction.reply({ content: '✅ Message d’accueil installé.', flags: MessageFlags.Ephemeral });
      }

      if (nom === 'installer-posting') {
        const marche = interaction.options.getString('marche').toUpperCase();
        const bouton = new ButtonBuilder().setCustomId(`poster:${marche}`).setLabel('Je veux poster').setStyle(ButtonStyle.Primary);
        await interaction.channel.send({
          content: `🎬 **Marché ${marche}** — Clique pour recevoir une vidéo nettoyée à poster :`,
          components: [new ActionRowBuilder().addComponents(bouton)],
        });
        return interaction.reply({ content: '✅ Bouton de posting installé.', flags: MessageFlags.Ephemeral });
      }

      if (nom === 'installer-tracking') {
        const marche = interaction.options.getString('marche').trim().toUpperCase();
        const bouton = new ButtonBuilder().setCustomId(`tracking:${marche}`).setLabel('Reçois mon lien tracking').setEmoji('🔗').setStyle(ButtonStyle.Primary);
        await interaction.channel.send({
          content: `🔗 **Lien tracking — marché ${marche}**\nClique pour recevoir **ton lien personnel** à mettre en bio / story. C’est toujours le même : chaque clic dessus est compté pour toi.`,
          components: [new ActionRowBuilder().addComponents(bouton)],
        });
        return interaction.reply({ content: '✅ Bouton de lien tracking installé.', flags: MessageFlags.Ephemeral });
      }

      if (nom === 'stock') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const n = (await videosDisponibles()).length;
        return interaction.editReply(`📦 Il reste **${n}** vidéo(s) à distribuer.`);
      }

      if (nom === 'bilan') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        return interaction.editReply(await envoyerBilan(false));
      }

      if (nom === 'stats') {
        if (!estAdmin(interaction.member)) {
          return interaction.reply({ content: '⛔ Commande réservée aux admins.', flags: MessageFlags.Ephemeral });
        }
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const [premier, ...suite] = decouperMessage(await bilanClics());
        await interaction.editReply({ content: premier, allowedMentions: { parse: [] } });
        for (const morceau of suite) await interaction.followUp({ content: morceau, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
        return;
      }
    }

    if (!interaction.isButton()) return;

    // ===== Bouton d'accueil : crée un salon privé =====
    if (interaction.customId === 'accueil_start') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const guild = interaction.guild;
      const user = interaction.user;

      // On redemande la liste à Discord : un salon supprimé ne doit plus compter
      const salons = await guild.channels.fetch();
      const existant = salons.find((c) => c?.topic === `accueil:${user.id}`);
      if (existant) return interaction.editReply(`Tu as déjà ton salon : ${existant}`);

      // Catégorie Accueil : si elle a été supprimée ou si l'identifiant est faux, on crée le salon sans catégorie
      let parent;
      if (cfg.accueilCategoryId) {
        if (salons.get(cfg.accueilCategoryId)?.type === ChannelType.GuildCategory) parent = cfg.accueilCategoryId;
        else await log('⚠️ ACCUEIL_CATEGORY_ID ne correspond à aucune catégorie du serveur : le salon d’accueil est créé sans catégorie. Corrige la valeur dans `.env`.');
      }

      const salon = await guild.channels.create({
        name: `accueil-${user.username}`,
        type: ChannelType.GuildText,
        parent,
        topic: `accueil:${user.id}`,
        permissionOverwrites: [
          { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
          { id: user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles] },
          { id: cfg.adminRoleId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] },
          { id: client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ManageChannels] },
        ],
      });
      await salon.send({
        content: `Bienvenue ${user} ! 🎉\n<@&${cfg.adminRoleId}> va bientôt te répondre ici. En attendant, présente-toi en quelques mots (ton expérience, tes disponibilités).`,
        allowedMentions: { users: [user.id], roles: [cfg.adminRoleId] },
      });
      await log(`👋 Nouveau salon d’accueil pour ${user} : ${salon}`);
      return interaction.editReply(`✅ Ton salon privé est prêt : ${salon}`);
    }

    // ===== Bouton « Reçois mon lien tracking » : donne le lien Short.io personnel du VA =====
    if (interaction.customId.startsWith('tracking:')) {
      const marche = interaction.customId.split(':')[1];
      if (!estVA(interaction.member)) {
        return interaction.reply({ content: '⛔ Ce bouton est réservé aux VA.', flags: MessageFlags.Ephemeral });
      }
      if (!cfg.shortioKey || !cfg.shortioDomain || !cfg.lienDestination) {
        return interaction.reply({ content: '⚠️ Les liens tracking ne sont pas encore configurés. Préviens un admin.', flags: MessageFlags.Ephemeral });
      }
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const { lien, nouveau } = await lienDuVA(interaction.member, marche);
      if (!lien) {
        await log(`⚠️ Impossible de créer le lien tracking de ${interaction.user} (${marche}) : Short.io ne répond pas.`);
        return interaction.editReply('😕 Impossible de créer ton lien pour le moment. Réessaie dans quelques minutes, les admins sont prévenus.');
      }
      if (nouveau) await log(`🔗 Nouveau lien tracking pour ${interaction.user} (${marche}) : ${lien}`);
      const embed = new EmbedBuilder().setColor(0x5865f2).setTitle(`🔗 Ton lien tracking (marché ${marche})`)
        .setDescription(
          `**${lien}**\n\n` +
          'Mets ce lien dans ta **bio** ou tes **stories**. C’est **toujours le même** : garde-le, tu peux recliquer sur le bouton pour le retrouver.\n' +
          'Chaque clic dessus est compté pour toi dans le bilan des clics.'
        );
      return interaction.editReply({ embeds: [embed] });
    }

    // ===== Bouton « Je veux poster » : donne une vidéo =====
    if (interaction.customId.startsWith('poster:')) {
      const marche = interaction.customId.split(':')[1];
      if (!estVA(interaction.member)) {
        return interaction.reply({ content: '⛔ Ce bouton est réservé aux VA.', flags: MessageFlags.Ephemeral });
      }
      const dernier = anticlic.get(interaction.user.id) || 0;
      if (Date.now() - dernier < 30_000) {
        return interaction.reply({ content: '⏳ Attends 30 secondes entre deux demandes.', flags: MessageFlags.Ephemeral });
      }
      anticlic.set(interaction.user.id, Date.now());
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });

      const resultat = await avecVerrou(async () => {
        const dispo = await videosDisponibles();
        if (!dispo.length) return null;
        const video = dispo[0];
        await video.prendre(interaction.member.displayName);
        return { video, restant: dispo.length - 1 };
      });

      if (!resultat) {
        await log(`🚨 <@&${cfg.adminRoleId}> Plus aucune vidéo en stock ! (${interaction.user} vient d’en demander une)`);
        return interaction.editReply('😕 Plus de vidéo disponible pour le moment. Les admins sont prévenus.');
      }

      const { video, restant } = resultat;
      const nomVA = interaction.member.displayName;
      await interaction.editReply('🧼 Nettoyage de ta vidéo en cours… (quelques secondes)');

      const dossier = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'bot-video-'));
      try {
        const entree = path.join(dossier, 'originale');
        let propre = null;
        try {
          await telecharger(video.url, entree);
          propre = await nettoyerFichier(entree, dossier).catch((e) => { console.error('Nettoyage :', e.message); return null; });
        } catch (e) {
          console.error('Téléchargement :', e.message);
          if (video.estLien) {
            // Lien cassé : la vidéo retourne dans le stock pour qu'un admin la corrige
            try { await video.remettre(); } catch (err) { console.error('Remise en stock :', err.message); }
            anticlic.delete(interaction.user.id);
            await log(`⚠️ lien invalide : ${video.origine} (${e.message}) — demandé par ${interaction.user}. ${video.apresErreur || 'La vidéo est remise dans le stock : corrige ou supprime ce message.'}`);
            return await interaction.editReply('😕 Impossible de récupérer cette vidéo (lien invalide). Les admins sont prévenus.');
          }
        }
        const { lien, nouveau: lienNouveau } = await lienDuVA(interaction.member, marche);

        const embed = new EmbedBuilder().setColor(0x57f287).setTitle(`🎬 Ta vidéo (marché ${marche})`)
          .setDescription(
            (propre
              ? 'Ta vidéo est en pièce jointe : télécharge-la, puis publie-la.\n'
              : '⚠️ La vidéo n’a pas pu être nettoyée : voici l’originale. Télécharge-la avec le bouton ci-dessous, puis publie-la.\n') +
            (video.legende ? `\n📝 **Légende proposée :**\n${video.legende}\n` : '') +
            (lien ? `\n🔗 **Ton lien perso à mettre en bio / story (toujours le même) :** ${lien}` : '') +
            '\n\n⚠️ Ce message disparaîtra : télécharge la vidéo maintenant.'
          );
        const reponse = { content: null, embeds: [embed] };
        if (propre) {
          reponse.files = [{ attachment: propre, name: 'video.mp4' }];
          reponse.components = [];
        } else {
          const boutonDl = new ButtonBuilder().setLabel('Télécharger la vidéo').setStyle(ButtonStyle.Link).setURL(video.lienVA);
          reponse.components = [new ActionRowBuilder().addComponents(boutonDl)];
        }

        statsDuJour.set(interaction.user.id, (statsDuJour.get(interaction.user.id) || 0) + 1);
        await log(`📹 ${interaction.user} a pris une vidéo (marché ${marche}) ${propre ? '🧼' : '⚠️ non nettoyée'}${lien ? ` — lien : ${lien}${lienNouveau ? ' (🆕 nouveau lien créé)' : ''}` : ''} — reste **${restant}**`);
        if (restant <= cfg.alerteStock) {
          await log(`⚠️ <@&${cfg.adminRoleId}> Stock bas : plus que **${restant}** vidéo(s).`);
        }
        return await interaction.editReply(reponse);
      } finally {
        await fs.promises.rm(dossier, { recursive: true, force: true }).catch(() => {});
      }
    }
  } catch (e) {
    console.error('Erreur :', e);
    const action = interaction.isChatInputCommand?.() ? `/${interaction.commandName}` : `bouton « ${interaction.customId} »`;
    await log(`❌ Erreur (${action}, par ${interaction.user}) : ${e.message}`);
    const texte = '❌ Une erreur est survenue. Préviens un admin.';
    if (interaction.deferred || interaction.replied) interaction.editReply(texte).catch(() => {});
    else interaction.reply({ content: texte, flags: MessageFlags.Ephemeral }).catch(() => {});
  }
});

process.on('unhandledRejection', (e) => console.error('Erreur non gérée :', e));
client.login(cfg.token);
