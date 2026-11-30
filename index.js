// =====================================================================
//  BOT DE L'AGENCE — accueil, distribution de vidéos, rappels, bilan
//  Tu n'as RIEN à modifier dans ce fichier : tout se règle avec les
//  "variables" (voir le guide README.md).
// =====================================================================

require('dotenv').config();
const {
  Client, GatewayIntentBits, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  ChannelType, PermissionFlagsBits, EmbedBuilder, MessageFlags, SlashCommandBuilder, UserSelectMenuBuilder,
} = require('discord.js');
const cron = require('node-cron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { execFile } = require('node:child_process');
const dns = require('node:dns').promises;
const ffmpegPath = require('ffmpeg-static');

// ---------- Où le bot garde ses données (vidéos déjà envoyées, liens des VA, parrainage…) ----------
// Sur Railway, les fichiers du bot sont effacés à chaque redéploiement : il faut un « Volume ».
// Railway donne alors son chemin dans RAILWAY_VOLUME_MOUNT_PATH, utilisé automatiquement.
// Sur un PC, c'est le dossier « donnees » à côté de ce fichier.
const DOSSIER_DONNEES = process.env.DOSSIER_DONNEES || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(__dirname, 'donnees');
const SANS_VOLUME_SUR_RAILWAY = Boolean(process.env.RAILWAY_ENVIRONMENT_NAME || process.env.RAILWAY_PROJECT_ID) &&
  !process.env.DOSSIER_DONNEES && !process.env.RAILWAY_VOLUME_MOUNT_PATH;
let restaurationEnCours = false; // pendant /restaurer : plus aucune écriture, pour ne pas écraser les fichiers importés

// ---------- Réglages (lus depuis les variables) ----------
const cfg = {
  token: process.env.DISCORD_TOKEN,
  guildId: process.env.GUILD_ID,
  adminRoleId: process.env.ADMIN_ROLE_ID,
  vaRoleId: process.env.VA_ROLE_ID,
  ownerNom: (process.env.OWNER_NOM || 'Owner').trim().slice(0, 80) || 'Owner', // nom affiché par /owner
  ownerAvatar: (process.env.OWNER_AVATAR || '').trim() || null,                 // photo de /owner (vide = logo du serveur)
  stockChannelId: process.env.STOCK_CHANNEL_ID,
  postingChannelId: process.env.POSTING_CHANNEL_ID,
  logChannelId: process.env.LOG_CHANNEL_ID,
  accueilCategoryId: process.env.ACCUEIL_CATEGORY_ID || null,
  heureRappel: process.env.HEURE_RAPPEL || '10:00',
  heureBilan: process.env.HEURE_BILAN || '23:00',
  fuseau: process.env.FUSEAU || 'Europe/Paris',
  alerteStock: parseInt(process.env.ALERTE_STOCK || '5', 10),
  shortioKey: (process.env.SHORTIO_API_KEY || '').trim(),
  shortioDomain: (process.env.SHORTIO_DOMAIN || '').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '').toLowerCase(),
  statsChannelId: process.env.STATS_CHANNEL_ID || null,
  nomModele: (process.env.NOM_MODELE || '').trim(),
  lienDestination: process.env.LIEN_DESTINATION,
  heureStats: process.env.HEURE_STATS || '00:05',
  heureDailyStat: process.env.HEURE_DAILY_STAT || '23:30', // daily stat de la journée en cours dans #daily-stat
  heureStatSemaine: process.env.HEURE_STAT_SEMAINE || '09:00', // le lundi : stat de la semaine passée dans #bot-admin
  paysEligibles: (process.env.PAYS_ELIGIBLES || 'US,CA,GB,FR,CH').split(/[\s,;]+/)
    .map((p) => p.trim().toUpperCase()).filter((p) => /^[A-Z]{2}$/.test(p)),
  prixParClic: prixLu(process.env.PRIX_PAR_CLIC, 0.04),
  seuilPaiement: parseInt(process.env.SEUIL_PAIEMENT || '100', 10) || 0, // clics éligibles minimum sur la semaine pour être payé
  heuresPosts: (process.env.HEURES_POSTS ?? '16:00,19:00,22:00').split(/[\s,;]+/).filter((h) => /^\d{1,2}:\d{2}$/.test(h)),
  delaiDemandeLien: parseInt(process.env.DELAI_DEMANDE_LIEN || '60', 10),
  reseauPosts: (process.env.RESEAU_POSTS || 'Instagram').trim(),
  telegramToken: (process.env.TELEGRAM_BOT_TOKEN || '').trim(),
  telegramCanalId: idCanalTelegram(process.env.TELEGRAM_CANAL_ID),
  parrainagePrime: prixLu(process.env.PARRAINAGE_PRIME, 10),
  parrainageSeuil: parseInt(process.env.PARRAINAGE_SEUIL || '500', 10),
  // Radar des faux clics (voir README)
  radarSeuilSuspect: parseInt(process.env.RADAR_SEUIL_SUSPECT || '30', 10),       // % de faux clics → 🔴
  radarSeuilSurveiller: parseInt(process.env.RADAR_SEUIL_SURVEILLER || '10', 10), // % de faux clics → 🟠
  radarMinVisites: parseInt(process.env.RADAR_MIN_VISITES || '10', 10),           // moins de visites → ⚪
  radarMaxOrdinateur: parseInt(process.env.RADAR_MAX_ORDINATEUR || '20', 10),     // % de clics d'ordinateur toléré
  radarProvenanceVide: /^(vrai|oui|true)$/i.test((process.env.RADAR_PROVENANCE_VIDE || '').trim()), // lien ouvert directement = vrai clic ?
  radarReseauxSuspects: (process.env.RADAR_RESEAUX_SUSPECTS || '').split(/[,;]+/).map((s) => s.trim()).filter(Boolean),
  radarHeure: /^\d{1,2}:\d{2}$/.test(process.env.RADAR_HEURE || '') ? process.env.RADAR_HEURE : '21:30', // le dimanche
  radarAvertirVA: /^(oui|true|1|on)$/i.test((process.env.RADAR_AVERTIR_VA || '').trim()),
  googleApiKey: process.env.GOOGLE_API_KEY,
  driveDossierId: idDossierDrive(process.env.GDRIVE_DOSSIER),
};

// ---------- Modèles : chacune a son stock de vidéos, ses boutons et son canal Telegram ----------
// Modèle 1 = les réglages habituels (NOM_MODELE, STOCK_CHANNEL_ID, LIEN_DESTINATION, TELEGRAM_CANAL_ID).
// Modèles 2 à 9 : MODELE2_NOM, MODELE2_STOCK_CHANNEL_ID, MODELE2_TELEGRAM_CANAL_ID, MODELE2_LIEN_DESTINATION…
// (un modèle compte dès que son salon de stock est renseigné).
cfg.modeles = [{
  num: 1,
  nom: cfg.nomModele,
  stockChannelId: cfg.stockChannelId,
  lienDestination: cfg.lienDestination,
  telegramCanalId: cfg.telegramCanalId,
  driveDossierId: cfg.driveDossierId,
  shortioDomain: cfg.shortioDomain,
}];
for (let n = 2; n <= 9; n++) {
  const v = (cle) => (process.env[`MODELE${n}_${cle}`] || '').trim();
  if (!v('STOCK_CHANNEL_ID')) continue;
  cfg.modeles.push({
    num: n,
    nom: v('NOM') || `Modèle ${n}`,
    stockChannelId: v('STOCK_CHANNEL_ID'),
    lienDestination: v('LIEN_DESTINATION') || null,
    telegramCanalId: idCanalTelegram(v('TELEGRAM_CANAL_ID')),
    driveDossierId: idDossierDrive(v('GDRIVE_DOSSIER')),
    // Domaine Short.io de ce modèle (même clé SHORTIO_API_KEY) ; vide = le domaine du modèle 1
    shortioDomain: v('SHORTIO_DOMAIN').replace(/^https?:\/\//, '').replace(/\/.*$/, '').toLowerCase() || cfg.shortioDomain,
  });
}
const plusieursModeles = () => cfg.modeles.length > 1;
function modeleNum(n) {
  return cfg.modeles.find((m) => m.num === Number(n)) || cfg.modeles[0];
}
// Numéro du modèle d'après le salon, quand l'option « modele » n'est pas remplie :
// « posting-modele2-us » ou « link-tracking-2 » dans la catégorie « MODELE US 2 » → 2. Sinon 1.
function modeleDuSalon(salon) {
  const simplifier = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const nom = simplifier(salon?.name);
  const categorie = simplifier(salon?.parent?.name);
  const n = nom.match(/model(?:e)?[\s_-]*(\d)/)?.[1]       // « posting-modele2-us », « bio-model-2 »
    || categorie.match(/model(?:e)?\b.*?(\d)\s*$/)?.[1]     // catégorie « MODELE US 2 »
    || categorie.match(/model(?:e)?[\s_-]*(\d)/)?.[1];      // catégorie « Modèle 2 »
  return Number(n) || 1;
}

// Clé d'un lien de VA : « idDiscord:MARCHÉ » pour le modèle 1, « idDiscord:MARCHÉ:M2 » pour le modèle 2…
function modeleDeCle(cle) {
  return Number(String(cle).match(/:M(\d+)$/)?.[1] || 1);
}
// « Stacy » (un seul modèle) ou « Stacy — Modèle 2 » (pour savoir de quel modèle vient le lien)
function nomAvecModele(cle, info) {
  return plusieursModeles() ? `${info.nom} — ${modeleNum(modeleDeCle(cle)).nom || `Modèle ${modeleDeCle(cle)}`}` : info.nom;
}

// « 0,04 » ou « 0.04 » -> 0.04 (valeur par défaut si vide ou illisible)
function prixLu(valeur, defaut) {
  const n = parseFloat(String(valeur ?? '').replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : defaut;
}

// Identifiant de canal Telegram : il commence toujours par « -100 ». Si le signe moins a été oublié
// (« 1004499422332 »), on le remet (« -1004499422332 »).
function idCanalTelegram(valeur) {
  const v = String(valeur || '').trim().replace(/^"|"$/g, '');
  if (!v) return null;
  return /^100\d{7,}$/.test(v) ? `-${v}` : v;
}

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
    GatewayIntentBits.GuildInvites, // parrainage : savoir par quel lien un membre arrive
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

// ---------- Statistiques du jour (remises à zéro après le bilan) ----------
const statsDuJour = new Map(); // id du VA -> nombre de vidéos prises
const anticlic = new Map();    // id -> moment du dernier clic (anti double-clic)
const alertesStock = new Set(); // VA déjà signalés « stock bas » aujourd'hui
const anticlicStats = new Map(); // id -> moment de la dernière demande de statistiques

// ---------- Verrou : une distribution à la fois (l'historique des envois reste juste) ----------
let file = Promise.resolve();
function avecVerrou(fn) {
  const p = file.then(fn, fn);
  file = p.catch(() => {});
  return p;
}

// ---------- Outils ----------
// Nom sans accents ni majuscules ni symboles, pour comparer (« Stacy ✨ » = « stacy »)
function normaliserNom(texte) {
  return String(texte || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}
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

// Toutes les vidéos postées dans #videos-stock, de la plus ancienne à la plus récente.
// Elles restent dans le stock après l'envoi (chaque copie est nettoyée, donc différente) ;
// le ✅ du bot indique seulement qu'elle a déjà été donnée au moins une fois.
async function videosDiscord(stockChannelId = cfg.stockChannelId) {
  const ch = await client.channels.fetch(stockChannelId);
  const messages = [];
  let before;
  for (let i = 0; i < 10; i++) { // jusqu'à 1000 messages
    const lot = await ch.messages.fetch({ limit: 100, before });
    if (lot.size === 0) break;
    for (const m of lot.values()) {
      if (sourceVideo(m)) messages.push(m);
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
      dejaDonnee: !!m.reactions.cache.get('✅')?.me, // donnée avant l'historique des envois
      prendre: () => m.react('✅'), // repère « déjà donnée au moins une fois »
      remettre: async () => {},     // lien cassé : elle reste dans le stock, un admin la corrige
    }];
  }));
  return listes.flat();
}

// ---------- Historique des envois : qui a reçu quelle vidéo ----------
// Sert à faire tourner le stock : chaque VA reçoit d'abord les vidéos qu'il n'a jamais eues,
// en commençant par les moins données. cle de la vidéo -> { nb, vas: { idDiscord: date } }
const FICHIER_ENVOIS = path.join(DOSSIER_DONNEES, 'videos-envoyees.json');
const envoisVideos = chargerJson(FICHIER_ENVOIS, {});

function dejaRecue(video, idVA) {
  return envoisVideos[video.cle]?.vas?.[idVA] || null;
}

// Choisit la vidéo à donner à ce VA :
// 1) une qu'il n'a jamais reçue, la moins donnée aux autres (puis la plus ancienne du stock) ;
// 2) s'il les a toutes eues, celle qu'il a reçue il y a le plus longtemps.
function choisirVideo(videos, idVA) {
  const nb = (v) => envoisVideos[v.cle]?.nb ?? (v.dejaDonnee ? 1 : 0);
  const jamais = videos.filter((v) => !dejaRecue(v, idVA));
  if (jamais.length) return jamais.reduce((a, b) => (nb(b) < nb(a) ? b : a));
  return videos.reduce((a, b) => (dejaRecue(b, idVA) < dejaRecue(a, idVA) ? b : a));
}

async function noterEnvoi(video, idVA) {
  const e = envoisVideos[video.cle] ||= { nb: video.dejaDonnee ? 1 : 0, vas: {} };
  e.nb += 1;
  e.vas[idVA] = new Date().toISOString();
  await sauverJson(FICHIER_ENVOIS, envoisVideos);
}

// La vidéo n'a finalement pas pu être envoyée (lien cassé) : on efface cet envoi
async function annulerEnvoi(video, idVA) {
  const e = envoisVideos[video.cle];
  if (!e?.vas?.[idVA]) return;
  e.nb -= 1;
  delete e.vas[idVA];
  await sauverJson(FICHIER_ENVOIS, envoisVideos);
}

// ---------- Dossier Google Drive (facultatif, via l'API officielle) ----------
// Les vidéos du dossier mises de côté (illisibles) sont notées dans ce fichier pour ne plus être proposées.
// (Les anciennes lignes « va » datent de quand une vidéo n'était donnée qu'une fois.)
const FICHIER_DRIVE = path.join(DOSSIER_DONNEES, 'drive-distribuees.json');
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
  await sauverJson(FICHIER_DRIVE, driveDistribuees);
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

// Une vidéo Drive qui n'a pas pu être téléchargée est mise de côté quelques heures seulement,
// puis reproposée (souvent une erreur passagère de Google) : le stock ne se vide jamais.
const DUREE_MISE_DE_COTE = 6 * 3_600_000;
function misDeCote(idFichier) {
  const d = driveDistribuees[idFichier];
  return !!d?.erreur && Date.now() - (Date.parse(d.date) || 0) < DUREE_MISE_DE_COTE;
}

// Vidéos d'un dossier Drive (celles mises de côté sont marquées misDeCote)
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
  return fichiers.map((f) => {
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
      apresErreur: 'Elle est mise de côté 6 h, puis reproposée automatiquement.',
      misDeCote: misDeCote(f.id),
      dejaDonnee: !!driveDistribuees[f.id] && !driveDistribuees[f.id].erreur, // donnée avant l'historique des envois
      prendre: async () => {},              // elle reste disponible pour les autres VA
      // Vidéo illisible : on la met de côté quelques heures pour qu'elle ne bloque pas les suivantes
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

// Nombre de vidéos du stock, par modèle : « **12** » ou « Maeva **12** · Lina **30** »
async function texteStock() {
  const parts = [];
  for (const m of cfg.modeles) {
    const n = await videosDisponibles(m.num).then((v) => v.length).catch(() => '?');
    parts.push(plusieursModeles() ? `${m.nom || `modèle ${m.num}`} **${n}**` : `**${n}**`);
  }
  return parts.join(' · ');
}

// Toutes les vidéos à distribuer pour un modèle : d'abord celles de son salon de stock (fichiers, liens, dossiers),
// puis celles de son dossier Google Drive (facultatif). Une même vidéo n'apparaît qu'une fois.
async function videosDisponibles(num = 1) {
  const modele = modeleNum(num);
  const [discord, drive] = await Promise.all([
    videosDiscord(modele.stockChannelId),
    modele.driveDossierId ? videosDuDossier(modele.driveDossierId) : [],
  ]);
  const vues = new Set();
  const toutes = [...discord, ...drive].filter((v) => !vues.has(v.cle) && vues.add(v.cle));
  // Si tout est mis de côté, on retente quand même plutôt que de dire « plus de vidéo »
  const utilisables = toutes.filter((v) => !v.misDeCote);
  return utilisables.length ? utilisables : toutes;
}

// ---------- Lien Short.io personnel de chaque VA (un seul par VA, tous marchés confondus, toujours le même) ----------
const FICHIER_LIENS = path.join(DOSSIER_DONNEES, 'liens-va.json');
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
  await sauverJson(FICHIER_LIENS, liensVA);
}

// Renvoie { lien, nouveau } : le lien déjà attribué au VA, sinon en crée un.
// Si son lien a été supprimé dans Short.io, un nouveau est créé (sinon le VA recevrait un lien mort).
// UN SEUL lien par VA ET PAR MODÈLE, quel que soit le marché du bouton : la clé garde la forme
// « idDiscord:MARCHÉ » (modèle 1) ou « idDiscord:MARCHÉ:M2 » (modèle 2…), marché du premier bouton cliqué.
// Deux demandes en même temps pour le même VA et le même modèle (double clic, vidéo + bouton tracking)
// partagent la même réponse : jamais deux liens pour un même VA sur un même modèle.
const liensEnCours = new Map(); // « idDiscord:modèle » -> demande en cours
function cleDuVA(idDiscord, num = 1) {
  return Object.keys(liensVA).find((k) => k.startsWith(`${idDiscord}:`) && modeleDeCle(k) === Number(num)) || null;
}
function nouvelleCle(idDiscord, marche, num = 1) {
  return Number(num) === 1 ? `${idDiscord}:${marche}` : `${idDiscord}:${marche}:M${num}`;
}
function lienDuVA(member, marche, num = 1) {
  const enCours = `${member.id}:${num}`;
  if (!liensEnCours.has(enCours)) {
    liensEnCours.set(enCours, obtenirLienDuVA(member, marche, false, num).finally(() => liensEnCours.delete(enCours)));
  }
  return liensEnCours.get(enCours);
}

async function obtenirLienDuVA(member, marche, forcer = false, num = 1) {
  const modele = modeleNum(num);
  const cle = cleDuVA(member.id, modele.num) || nouvelleCle(member.id, marche, modele.num);
  if (liensVA[cle] && !forcer) {
    const ancien = liensVA[cle].lien;
    if ((await lienExiste(ancien)) !== false) return { lien: ancien, nouveau: false };
    idsShortio.delete(ancien);
    await log(`🔁 Le lien Short.io de ${member}${plusieursModeles() ? ` (${modele.nom})` : ''} n’existe plus dans Short.io (${ancien}) : un nouveau lien va être créé. Ses anciens clics sont perdus.`);
  }
  // Avec le nom du modèle : titre « Maeva Johnson — VA » dans Short.io, et lien « domaine/maeva-johnson-k3x9 »,
  // sauf si le domaine porte déjà son nom (maevajohnson.s.gy) : le lien reste alors court (maevajohnson.s.gy/k3x9).
  // Le nom du VA n'apparaît jamais dans le lien lui-même (les fans le voient).
  const titre = modele.nom ? `${modele.nom} — ${member.displayName}` : member.displayName;
  // Avec le bot Telegram : le lien mène au lien d'invitation personnel du VA dans le canal du modèle (pour
  // compter ses abonnés). S'il en avait déjà un (lien Short.io supprimé puis recréé), on le garde.
  const invitation = await invitationDuVA(cle, member.displayName);
  const lien = await creerLienShortio(titre, prefixeDesLiens(modele), invitation || modele.lienDestination, modele.shortioDomain);
  if (!lien) return { lien: null, nouveau: false };
  liensVA[cle] = { ...liensVA[cle], lien, nom: member.displayName, date: new Date().toISOString(), ...(invitation ? { invitation } : {}) };
  await sauverLiensVA();
  return { lien, nouveau: true };
}

// « Maeva Johnson » -> « maeva-johnson » (sans accents ni espaces, pour la fin du lien)
function slugifier(texte) {
  return texte.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
}

// Début de la fin du lien : le nom de la modèle, sauf s'il est déjà dans le domaine
function prefixeDesLiens(modele = cfg.modeles[0]) {
  if (!modele.nom) return '';
  const slug = slugifier(modele.nom);
  const domaine = (modele.shortioDomain || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return domaine.includes(slug.replace(/-/g, '')) ? '' : slug;
}

// Petit code unique au hasard (sans 0/o, 1/l/i, faciles à confondre)
function codeAuHasard(longueur = 4) {
  const lettres = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from({ length: longueur }, () => lettres[Math.floor(Math.random() * lettres.length)]).join('');
}

// Crée un lien de suivi Short.io (facultatif). Avec un préfixe, la fin du lien est « préfixe-code ».
async function creerLienShortio(titre, prefixe = '', destination = cfg.lienDestination, domaine = cfg.shortioDomain) {
  if (!cfg.shortioKey || !domaine || !destination) return null;
  for (let essai = 0; essai < 5; essai++) {
    const corps = { domain: domaine, originalURL: destination, title: titre, allowDuplicates: true };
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

// ---------- Telegram : un lien d'invitation par VA, pour compter les abonnés qu'il amène dans le canal ----------
// Le bot Telegram (créé avec @BotFather) doit être administrateur du canal, avec le droit « Inviter des
// utilisateurs via un lien ». Telegram lui signale chaque arrivée avec le lien d'invitation utilisé.
// Les abonnés sont seulement comptés (rien n'est payé dessus).
const FICHIER_TELEGRAM = path.join(DOSSIER_DONNEES, 'telegram.json');
const FICHIER_ABONNES = path.join(DOSSIER_DONNEES, 'abonnes.json');
const etatTelegram = chargerJson(FICHIER_TELEGRAM, { offset: 0, canalId: null, canalNom: null, demandes: {} });
const abonnes = chargerJson(FICHIER_ABONNES, {}); // "idDiscord:MARCHÉ" -> { idTelegram: { arrivee, depart } }

// Avant, un VA avait un lien par marché. Au démarrage, s'il en a plusieurs, on garde le plus ancien ;
// les autres sont retirés du bot (notés dans liens-va-retires.json), leurs abonnés et leur invitation
// Telegram passent sur le lien gardé. Le bot les signale dans #bot-admin pour les supprimer de Short.io.
const doublonsRetires = fusionnerLiensEnDouble();
function fusionnerLiensEnDouble() {
  const parVA = {};
  // (par VA ET par modèle : le lien du modèle 2 n'est jamais un doublon de celui du modèle 1)
  for (const [cle, info] of Object.entries(liensVA)) (parVA[`${cle.split(':')[0]}:M${modeleDeCle(cle)}`] ||= []).push([cle, info]);
  const retires = [];
  for (const liste of Object.values(parVA)) {
    if (liste.length < 2) continue;
    liste.sort((a, b) => String(a[1].date).localeCompare(String(b[1].date)));
    const [cleGardee, garde] = liste[0];
    for (const [cle, info] of liste.slice(1)) {
      if (info.invitation) garde.anciennesInvitations = [...(garde.anciennesInvitations || []), info.invitation];
      if (abonnes[cle]) {
        abonnes[cleGardee] = { ...abonnes[cle], ...abonnes[cleGardee] };
        delete abonnes[cle];
      }
      retires.push({ cle, ...info, remplacePar: garde.lien, retireLe: new Date().toISOString() });
      delete liensVA[cle];
    }
  }
  if (!retires.length) return [];
  const ecrire = (fichier, donnees) => { // écrit à côté puis remplace : jamais de fichier à moitié écrit
    fs.writeFileSync(fichier + '.tmp', JSON.stringify(donnees, null, 2));
    fs.renameSync(fichier + '.tmp', fichier);
  };
  const fichierRetires = path.join(DOSSIER_DONNEES, 'liens-va-retires.json');
  const dejaRetires = fs.existsSync(fichierRetires) ? JSON.parse(fs.readFileSync(fichierRetires, 'utf8')) : [];
  ecrire(fichierRetires, [...dejaRetires, ...retires]);
  ecrire(FICHIER_LIENS, liensVA);
  if (Object.keys(abonnes).length) ecrire(FICHIER_ABONNES, abonnes);
  return retires;
}

function chargerJson(fichier, defaut) {
  try {
    return { ...defaut, ...JSON.parse(fs.readFileSync(fichier, 'utf8')) };
  } catch (e) {
    if (e.code === 'ENOENT') return defaut;
    console.error(`❌ Le fichier ${fichier} est illisible (${e.message}). Corrige-le ou supprime-le.`);
    process.exit(1);
  }
}

async function sauverJson(fichier, donnees) {
  if (restaurationEnCours) return;
  await fs.promises.mkdir(path.dirname(fichier), { recursive: true });
  const temporaire = fichier + '.tmp'; // écrit à côté puis remplace : jamais de fichier à moitié écrit
  await fs.promises.writeFile(temporaire, JSON.stringify(donnees, null, 2));
  await fs.promises.rename(temporaire, fichier);
}

// ---------- Sauvegarde / restauration de toutes les données (commandes /sauvegarde et /restaurer) ----------
// Un seul fichier .json qui contient tous les fichiers du dossier de données.
const NOM_FICHIER_DONNEES = /^[\w-][\w.-]*\.json$/;

function sauvegardeComplete() {
  const fichiers = {};
  for (const nom of fs.existsSync(DOSSIER_DONNEES) ? fs.readdirSync(DOSSIER_DONNEES) : []) {
    if (!NOM_FICHIER_DONNEES.test(nom)) continue;
    fichiers[nom] = JSON.parse(fs.readFileSync(path.join(DOSSIER_DONNEES, nom), 'utf8'));
  }
  return { bot: 'bot-agence', version: 1, date: new Date().toISOString(), fichiers };
}

// Vérifie le fichier de sauvegarde, puis écrit chaque fichier. Renvoie la liste des fichiers restaurés.
async function restaurerSauvegarde(sauvegarde) {
  const fichiers = sauvegarde?.bot === 'bot-agence' && sauvegarde.fichiers;
  if (!fichiers || typeof fichiers !== 'object') throw new Error('ce n’est pas une sauvegarde du bot');
  const noms = Object.keys(fichiers);
  if (!noms.length) throw new Error('la sauvegarde est vide');
  const invalide = noms.find((n) => !NOM_FICHIER_DONNEES.test(n) || typeof fichiers[n] !== 'object' || fichiers[n] === null);
  if (invalide) throw new Error(`élément invalide dans la sauvegarde : ${invalide}`);
  restaurationEnCours = true; // bloque les sauvegardes automatiques jusqu'au redémarrage
  await new Promise((r) => setTimeout(r, 1000)); // laisse finir une écriture déjà commencée
  fs.mkdirSync(DOSSIER_DONNEES, { recursive: true });
  for (const nom of noms) {
    const fichier = path.join(DOSSIER_DONNEES, nom);
    fs.writeFileSync(fichier + '.tmp', JSON.stringify(fichiers[nom], null, 2));
    fs.renameSync(fichier + '.tmp', fichier);
  }
  return noms;
}

// Canal Telegram d'un modèle : MODELEn_TELEGRAM_CANAL_ID, ou pour le modèle 1 TELEGRAM_CANAL_ID
// (sinon le canal où le bot a été mis administrateur en premier)
function canalTelegram(num = 1) {
  const m = modeleNum(num);
  return m.telegramCanalId || (m.num === 1 ? etatTelegram.canalId : null);
}
function telegramPret(num = 1) {
  return Boolean(cfg.telegramToken && canalTelegram(num));
}
// Le modèle dont c'est le canal Telegram (ou null)
function modeleDuCanal(chatId) {
  return cfg.modeles.find((m) => canalTelegram(m.num) && String(canalTelegram(m.num)) === String(chatId)) || null;
}

async function appelTelegram(methode, params = {}) {
  const r = await fetch(`https://api.telegram.org/bot${cfg.telegramToken}/${methode}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(params),
  });
  const d = await r.json().catch(() => ({}));
  if (!d.ok) throw Object.assign(new Error(`Telegram : ${d.description || `erreur ${r.status}`}`), { status: d.error_code || r.status });
  return d.result;
}

// Le lien d'invitation Telegram personnel du VA (créé la première fois), ou null sans bot Telegram
async function invitationDuVA(cle, nom) {
  if (liensVA[cle]?.invitation) return liensVA[cle].invitation;
  const num = modeleDeCle(cle);
  if (!telegramPret(num)) return null;
  try {
    const lien = await appelTelegram('createChatInviteLink', { chat_id: canalTelegram(num), name: String(nom).slice(0, 32) });
    return lien.invite_link;
  } catch (e) {
    console.error('Lien d’invitation Telegram :', e.message);
    await log(`⚠️ Impossible de créer le lien d’invitation Telegram de ${nom}${plusieursModeles() ? ` (${modeleNum(num).nom})` : ''} : ${e.message}. Vérifie que le bot Telegram est administrateur du canal avec le droit « Inviter des utilisateurs via un lien ».`);
    return null;
  }
}

// Change la destination d'un lien Short.io existant (le lien court, lui, ne change pas)
async function modifierDestinationShortio(idLien, destination) {
  const r = await fetch(`https://api.short.io/links/${encodeURIComponent(idLien)}`, {
    method: 'POST',
    headers: { authorization: cfg.shortioKey, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ originalURL: destination }),
  });
  if (!r.ok) throw Object.assign(new Error(`Short.io a répondu ${r.status}`), { status: r.status });
}

// Les VA qui avaient déjà un lien Short.io reçoivent leur lien d'invitation, et leur lien Short.io est redirigé dessus
async function brancherInvitations() {
  if (!cfg.shortioKey || !cfg.modeles.some((m) => telegramPret(m.num))) return;
  let n = 0;
  for (const [cle, info] of Object.entries(liensVA)) {
    if (info.invitation || !telegramPret(modeleDeCle(cle))) continue;
    try {
      const [id] = await idDuLien(info.lien); // lien supprimé : il sera recréé (avec invitation) au prochain clic du VA
      const invitation = await invitationDuVA(cle, info.nom);
      if (!invitation) continue;
      await modifierDestinationShortio(id, invitation);
      info.invitation = invitation;
      await sauverLiensVA();
      n++;
    } catch (e) {
      if (e.status !== 404) console.error(`Redirection vers l’invitation Telegram (${info.lien}) :`, e.message);
    }
  }
  if (n) await log(`📲 ${n} lien(s) Short.io de VA redirigé(s) vers leur lien d’invitation Telegram personnel : leurs abonnés sont maintenant comptés.`);
}

const estMembre = (m) => ['creator', 'administrator', 'member'].includes(m?.status) || (m?.status === 'restricted' && m.is_member);

async function traiterMajTelegram(u) {
  // Le bot vient d'être ajouté comme administrateur d'un canal : on retient ce canal
  if (u.my_chat_member) {
    const { chat, new_chat_member: moi } = u.my_chat_member;
    if (chat.type !== 'channel' || moi.status !== 'administrator') return;
    const dejaConnu = modeleDuCanal(chat.id);
    if (dejaConnu) {
      if (!moi.can_invite_users) await log(`⚠️ Canal Telegram « ${chat.title} » : il manque au bot le droit « Inviter des utilisateurs via un lien ».`);
      brancherInvitations().catch((e) => console.error('Telegram :', e.message));
      return;
    }
    // Le modèle 1 a déjà son canal : ce nouveau canal est sans doute celui d'un autre modèle
    if (cfg.telegramCanalId || etatTelegram.canalId) {
      const sansCanal = cfg.modeles.filter((m) => m.num > 1 && !m.telegramCanalId).map((m) => m.num);
      await log(`📲 Bot Telegram administrateur d’un nouveau canal : « ${chat.title} » (identifiant \`${chat.id}\`).\n` +
        (sansCanal.length
          ? `Si c’est le canal du modèle ${sansCanal[0]}, ajoute dans Railway la variable \`MODELE${sansCanal[0]}_TELEGRAM_CANAL_ID=${chat.id}\`, puis laisse le bot redémarrer.`
          : `Pour l’utiliser pour un modèle, ajoute dans Railway \`MODELE2_TELEGRAM_CANAL_ID=${chat.id}\` (avec MODELE2_STOCK_CHANNEL_ID…).`));
      return;
    }
    etatTelegram.canalId = chat.id;
    etatTelegram.canalNom = chat.title;
    await sauverJson(FICHIER_TELEGRAM, etatTelegram);
    await log(`📲 Bot Telegram administrateur du canal « ${chat.title} » : les abonnés amenés par chaque VA sont maintenant comptés.` +
      (moi.can_invite_users ? '' : '\n⚠️ Il lui manque le droit « Inviter des utilisateurs via un lien » : ajoute-le dans les réglages des administrateurs du canal.'));
    brancherInvitations().catch((e) => console.error('Telegram :', e.message));
    return;
  }

  // Canal avec validation des demandes : on retient par quel lien la personne a demandé à entrer
  if (u.chat_join_request) {
    const { chat, from, invite_link: invitation } = u.chat_join_request;
    const modeleDemande = modeleDuCanal(chat.id);
    if (modeleDemande && invitation?.invite_link) {
      // (modèle 1 : clé « idTelegram » comme avant ; autres modèles : « idTelegram:Mn »)
      etatTelegram.demandes[modeleDemande.num === 1 ? from.id : `${from.id}:M${modeleDemande.num}`] = invitation.invite_link;
    }
    return;
  }

  const modele = u.chat_member && modeleDuCanal(u.chat_member.chat.id);
  if (!modele) return;
  const { old_chat_member: avant, new_chat_member: apres, invite_link: invitation, date } = u.chat_member;
  const idTelegram = apres.user.id;
  const quand = new Date(date * 1000).toISOString();
  // Abonnés comptés pour les VA de CE modèle seulement (chaque modèle a son canal)
  const abonnesDuModele = () => Object.entries(abonnes).filter(([cle]) => modeleDeCle(cle) === modele.num).map(([, m]) => m);

  if (!estMembre(avant) && estMembre(apres)) { // arrivée
    const cleDemande = modele.num === 1 ? idTelegram : `${idTelegram}:M${modele.num}`;
    const lien = invitation?.invite_link || etatTelegram.demandes[cleDemande];
    delete etatTelegram.demandes[cleDemande];
    const dejaCompte = abonnesDuModele().filter((m) => m[idTelegram]);
    if (dejaCompte.length) { // la même personne revient : elle n'est pas comptée deux fois
      for (const m of dejaCompte) m[idTelegram].depart = null;
    } else {
      // (anciennesInvitations : invitations des liens en double fusionnés, toujours comptées pour le VA)
      const cle = lien && Object.keys(liensVA).find((k) => modeleDeCle(k) === modele.num
        && (liensVA[k].invitation === lien || liensVA[k].anciennesInvitations?.includes(lien)));
      if (!cle) return; // pas venue par le lien d'un VA
      (abonnes[cle] ||= {})[idTelegram] = { arrivee: quand, depart: null };
    }
    await sauverJson(FICHIER_ABONNES, abonnes);
  } else if (estMembre(avant) && !estMembre(apres)) { // départ
    let change = false;
    for (const m of abonnesDuModele()) {
      if (m[idTelegram] && !m[idTelegram].depart) { m[idTelegram].depart = quand; change = true; }
    }
    if (change) await sauverJson(FICHIER_ABONNES, abonnes);
  }
}

// Écoute Telegram en continu. Si le PC est éteint, Telegram garde les arrivées jusqu'à 24 h.
async function demarrerTelegram() {
  if (!cfg.telegramToken) return;
  let moi;
  try {
    moi = await appelTelegram('getMe');
  } catch (e) {
    console.error(`⚠️ Bot Telegram : ${e.message} (vérifie TELEGRAM_BOT_TOKEN dans .env)`);
    await log(`⚠️ Bot Telegram non connecté : ${e.message}. Vérifie TELEGRAM_BOT_TOKEN dans .env.`);
    return;
  }
  console.log(`📲 Bot Telegram @${moi.username} connecté` + (canalTelegram()
    ? ` (canal ${etatTelegram.canalNom || canalTelegram()})`
    : ' — ajoute-le comme administrateur de ton canal pour compter les abonnés'));
  for (const m of cfg.modeles.filter((x) => x.num > 1)) {
    console.log(`📲 ${m.nom} : ${canalTelegram(m.num) ? `canal Telegram ${canalTelegram(m.num)}` : `pas de canal Telegram (MODELE${m.num}_TELEGRAM_CANAL_ID vide)`}`);
  }
  if (cfg.modeles.some((m) => telegramPret(m.num))) brancherInvitations().catch((e) => console.error('Telegram :', e.message));

  for (;;) {
    try {
      const majs = await appelTelegram('getUpdates', {
        offset: etatTelegram.offset,
        timeout: 50,
        allowed_updates: ['chat_member', 'chat_join_request', 'my_chat_member'],
      });
      for (const u of majs) {
        try { await traiterMajTelegram(u); } catch (e) { console.error('Telegram (arrivée/départ) :', e.message); }
        etatTelegram.offset = u.update_id + 1;
      }
      if (majs.length) await sauverJson(FICHIER_TELEGRAM, etatTelegram);
    } catch (e) {
      if (e.status === 401 || e.status === 404) {
        await log(`⚠️ Bot Telegram arrêté : ${e.message}. Vérifie TELEGRAM_BOT_TOKEN dans .env.`);
        return;
      }
      // 409 : ce bot Telegram est déjà utilisé par un autre programme (ou a un webhook)
      console.error('Telegram :', e.message);
      await new Promise((r) => setTimeout(r, 15_000));
    }
  }
}

// Abonnés amenés par un VA : un jour donné (« jj/mm/aaaa »), ou depuis le début (jour = null)
function abonnesDuVA(cle, jour) {
  let nouveaux = 0;
  let partis = 0;
  for (const a of Object.values(abonnes[cle] || {})) {
    if (!jour || dateFr(a.arrivee) === jour) nouveaux++;
    if (a.depart && (!jour || dateFr(a.depart) === jour)) partis++;
  }
  return { nouveaux, partis };
}

// ---------- Statistiques de clics Short.io (bilan dans #daily-stat et commande /stats) ----------
// Adresse des statistiques : api-v2.short.io. L'ancienne (statistics.short.io) répond 404 sans texte pour ce compte
// (constaté avec /test-shortio le 13/11/2026), alors que api-v2 renvoie les mêmes chiffres.
const HOTE_STATS = 'https://api-v2.short.io';
// API officielle : POST {HOTE_STATS}/statistics/link/{id} renvoie totalClicks (tous les clics)
// et humanClicks (clics humains). Avec le filtre include { human: true, countries: [...] }, on obtient les
// clics humains des pays éligibles, et leur répartition par pays. Clics de bots = totalClicks − humanClicks.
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
  const d = await appelShortio(`https://api.short.io/links/expand?domain=${encodeURIComponent(u.hostname)}&path=${encodeURIComponent(u.pathname.slice(1))}`)
    .catch((e) => { throw Object.assign(e, { introuvable: e.status === 404 }); });
  if (!d.idString && !d.id) throw Object.assign(new Error('lien introuvable dans Short.io'), { status: 404, introuvable: true });
  // Short.io donne deux identifiants (« idString » et « id ») : on garde les deux, les statistiques essaient l'un puis l'autre
  const ids = [...new Set([d.idString, d.id].filter(Boolean).map(String))];
  idsShortio.set(lien, ids);
  // On enregistre l'identifiant interne (idString, « lnk_… ») avec le lien du VA, pour référence
  const info = Object.values(liensVA).find((i) => i.lien === lien);
  if (info && d.idString && info.idShortio !== String(d.idString)) {
    info.idShortio = String(d.idString);
    await sauverLiensVA().catch((e) => console.error('Sauvegarde idString :', e.message));
  }
  return ids;
}

// true si le lien existe dans Short.io, false s'il a été supprimé, null si on ne sait pas (Short.io injoignable)
async function lienExiste(lien) {
  idsShortio.delete(lien); // on redemande toujours à Short.io
  try { await idDuLien(lien); return true; } catch (e) { return e.status === 404 ? false : null; }
}

// Statistiques d'un lien. Méthode 1 : statistiques du lien (/statistics/link/{id}). Si Short.io répond 404
// (cas constaté avec l'offre Free), méthode 2 : statistiques du domaine filtrées sur le chemin du lien,
// qui donnent les mêmes chiffres (total, humains, pays). La méthode qui marche est retenue.
let statsParDomaineSeulement = false;
async function statsShortio(lien, corps) {
  if (statsParDomaineSeulement) return statsParDomaine(lien, corps);
  try {
    const idEnMemoire = idsShortio.get(lien);
    try {
      return await statsParLien(lien, corps);
    } catch (e) {
      if (e.status !== 404 || !idEnMemoire) throw e;
      // L'identifiant gardé en mémoire est peut-être celui d'un ancien lien supprimé : on redemande l'actuel
      idsShortio.delete(lien);
      const ids = await idDuLien(lien);
      if (ids[0] === idEnMemoire[0]) throw e;
      console.log(`🔄 Identifiant Short.io mis à jour pour ${lien} : ${idEnMemoire[0]} → ${ids[0]}`);
      return await statsParLien(lien, corps);
    }
  } catch (e) {
    if (e.status !== 404 || e.introuvable) throw e; // lien vraiment supprimé : pas de secours
    try {
      const s = await statsParDomaine(lien, corps);
      if (!statsParDomaineSeulement) console.log('📊 Statistiques Short.io : passage aux statistiques du domaine (celles du lien répondent 404)');
      statsParDomaineSeulement = true;
      return s;
    } catch (e2) {
      throw Object.assign(new Error(`${e.message} · via le domaine : ${e2.message}`), { status: e2.status });
    }
  }
}

async function statsParDomaine(lien, corps) {
  const domaine = await idDomaine(new URL(lien).hostname);
  const chemin = new URL(lien).pathname;
  const r = await fetch(`${HOTE_STATS}/statistics/domain/${domaine}`, {
    method: 'POST',
    headers: { authorization: cfg.shortioKey, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ tz: cfg.fuseau, ...corps, include: { ...(corps.include || {}), paths: [chemin] } }),
  });
  if (!r.ok) {
    const detail = (await r.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 150);
    throw Object.assign(new Error(`Short.io a répondu ${r.status}${detail ? ` : ${detail}` : ''}`), { status: r.status });
  }
  const s = await r.json();
  return { ...s, totalClicks: s.totalClicks ?? s.clicks };
}

// GET {HOTE_STATS}/statistics/link/{id}?period=…&tz=… : méthode principale (le POST répond 500 sur les liens
// qui ont des clics, constaté le 13/11/2026). Le POST ne sert qu'en secours, ou pour les demandes filtrées
// (« include » : pays, humains), que le GET ne sait pas faire. Une nouvelle tentative en cas d'erreur 500.
async function statsParLien(lien, corps) {
  const ids = await idDuLien(lien);
  const params = new URLSearchParams({ tz: cfg.fuseau });
  for (const k of ['period', 'startDate', 'endDate', 'skipTops']) if (corps[k] !== undefined) params.set(k, String(corps[k]));
  const essais = [];
  if (!corps.include) for (const id of ids) essais.push({ id, nom: 'GET', url: `${HOTE_STATS}/statistics/link/${encodeURIComponent(id)}?${params}`, options: { method: 'GET' } });
  for (const id of ids) essais.push({ id, nom: 'POST', url: `${HOTE_STATS}/statistics/link/${encodeURIComponent(id)}`, options: { method: 'POST', body: JSON.stringify({ tz: cfg.fuseau, ...corps }) } });

  let premiere = null; // première erreur (celle de la méthode principale), montrée si tout échoue
  for (const e of essais) {
    for (let tentative = 1; tentative <= 2; tentative++) {
      const r = await fetch(e.url, { ...e.options, headers: { authorization: cfg.shortioKey, 'content-type': 'application/json', accept: 'application/json' } });
      if (r.ok) {
        if (e.id !== ids[0]) idsShortio.set(lien, [e.id]); // on retient l'identifiant qui marche
        return r.json();
      }
      // On garde le texte exact de Short.io pour savoir pourquoi il refuse
      const detail = (await r.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 150);
      const err = Object.assign(new Error(`Short.io a répondu ${r.status} (${e.nom} ${e.id})${detail ? ` : ${detail}` : ''}`), { status: r.status });
      premiere ||= err;
      if (r.status === 401 || r.status === 403) throw err; // clé refusée : inutile d'insister
      if (r.status >= 500 && tentative === 1) { await new Promise((ok) => setTimeout(ok, 1000)); continue; }
      break;
    }
  }
  throw premiere;
}

// Diagnostic au démarrage (posté dans #bot-admin) : vérifie la clé et le domaine Short.io réellement utilisés
// par le bot (variables de Railway), puis teste les statistiques sur un vrai lien. La clé n'est jamais affichée.
async function diagnosticShortio() {
  if (!cfg.shortioKey) return '🩺 **Diagnostic Short.io** : SHORTIO_API_KEY est vide.';
  const cle = cfg.shortioKey.trim();
  const lignes = ['🩺 **Diagnostic Short.io** (au démarrage)'];
  const type = cle.startsWith('sk_') ? 'secrète (sk_)' : cle.startsWith('pk_') ? '⚠️ PUBLIQUE (pk_) : elle ne permet pas de lire les statistiques' : `format inconnu (${cle.length} caractères)`;
  lignes.push(`• Clé API : ${type}${cle !== cfg.shortioKey ? ' — ⚠️ contient des espaces au début/à la fin' : ''}`);
  const appel = async (url, options = {}) => {
    const r = await fetch(url, { ...options, headers: { authorization: cfg.shortioKey, accept: 'application/json', 'content-type': 'application/json' } });
    const texte = await r.text().catch(() => '');
    let json = null;
    try { json = JSON.parse(texte); } catch {}
    return { status: r.status, json, texte: texte.replace(/\s+/g, ' ').slice(0, 120) };
  };
  const dom = await appel('https://api.short.io/api/domains');
  const hotes = Array.isArray(dom.json) ? dom.json.map((d) => d.hostname) : [];
  const domaineCfg = (cfg.shortioDomain || '').trim();
  const trouve = Array.isArray(dom.json) && dom.json.find((d) => d.hostname === domaineCfg);
  lignes.push(`• SHORTIO_DOMAIN = \`${domaineCfg || '(vide)'}\` → ${trouve ? `✅ trouvé dans le compte (id ${trouve.id})` : `❌ absent du compte (réponse ${dom.status}, domaines du compte : ${hotes.join(', ') || 'aucun'})`}`);
  const hotesLiens = [...new Set(Object.values(liensVA).map((i) => { try { return new URL(i.lien).hostname; } catch { return '?'; } }))];
  if (hotesLiens.length) lignes.push(`• Domaine des liens des VA : ${hotesLiens.map((h) => `\`${h}\`${h === domaineCfg ? '' : ' ⚠️ différent de SHORTIO_DOMAIN'}`).join(', ')}`);

  // Test des statistiques sur le premier lien qui existe encore
  for (const info of Object.values(liensVA)) {
    const u = new URL(info.lien);
    const exp = await appel(`https://api.short.io/links/expand?domain=${encodeURIComponent(u.hostname)}&path=${encodeURIComponent(u.pathname.slice(1))}`);
    if (exp.status === 404) continue;
    if (exp.status !== 200) { lignes.push(`• Lecture du lien ${info.lien} : ❌ ${exp.status} ${exp.texte}`); break; }
    lignes.push(`• Lien testé : ${info.lien} (idString \`${exp.json.idString}\`, id \`${exp.json.id}\`, domaine du lien n° ${exp.json.DomainId})`);
    for (const id of [...new Set([exp.json.idString, exp.json.id].filter(Boolean).map(String))]) {
      const st = await appel(`${HOTE_STATS}/statistics/link/${encodeURIComponent(id)}?period=today&tz=${encodeURIComponent(cfg.fuseau)}&skipTops=true`);
      lignes.push(`• Statistiques avec \`${id}\` : ${st.status === 200 ? `✅ OK (${st.json?.totalClicks ?? '?'} clics aujourd’hui)` : `❌ ${st.status} ${st.texte}`}`);
    }
    break;
  }
  if (trouve) {
    const sd = await appel(`${HOTE_STATS}/statistics/domain/${trouve.id}?period=today&tz=${encodeURIComponent(cfg.fuseau)}`);
    lignes.push(`• Statistiques du domaine : ${sd.status === 200 ? '✅ OK' : `❌ ${sd.status} ${sd.texte}`}`);
  }
  return lignes.join('\n');
}

// /test-shortio : fait les appels utiles à l'API Short.io et montre la réponse BRUTE de chacun
// (pour savoir ce que l'offre permet). La clé n'apparaît jamais dans le rapport.
async function testShortio() {
  const L = ['🧪 **Test brut de l’API Short.io**'];
  const appel = async (methode, url, corps) => {
    try {
      const r = await fetch(url, {
        method: methode,
        headers: { authorization: cfg.shortioKey, accept: 'application/json', ...(corps ? { 'content-type': 'application/json' } : {}) },
        ...(corps ? { body: JSON.stringify(corps) } : {}),
      });
      const texte = await r.text();
      let json = null;
      try { json = JSON.parse(texte); } catch {}
      return { status: r.status, texte, json };
    } catch (e) { return { status: 0, texte: e.message, json: null }; }
  };
  const brut = (t, n = 250) => `\`${(t || '(vide)').replace(/\s+/g, ' ').replace(/`/g, "'").slice(0, n)}\``;
  const ligne = (methode, url, r, corps) => L.push(`• ${methode} ${url.replace(/^https:\/\//, '')}${corps ? ` ${JSON.stringify(corps)}` : ''}\n  → **${r.status}** ${brut(r.texte)}`);

  // 1. Domaines
  const dom = await appel('GET', 'https://api.short.io/api/domains');
  const domaines = Array.isArray(dom.json) ? dom.json : [];
  L.push(`\n**1. Domaines** → ${dom.status} : ${domaines.map((d) => `${d.hostname} (id ${d.id})`).join(', ') || brut(dom.texte)}`);
  const d = domaines.find((x) => x.hostname === cfg.shortioDomain);
  if (!d) { L.push(`❌ ${cfg.shortioDomain} introuvable : arrêt du test.`); return L.join('\n'); }

  // 2. Liste des liens : y a-t-il un nombre de clics ?
  const urlListe = `https://api.short.io/api/links?domain_id=${d.id}&limit=150`;
  const liste = await appel('GET', urlListe);
  const liens = liste.json?.links || [];
  L.push(`\n**2. Liste des liens** GET ${urlListe.replace('https://', '')} → **${liste.status}**, ${liens.length} lien(s)`);
  if (liens[0]) {
    L.push(`Champs d’un lien : ${Object.keys(liens[0]).join(', ')}`);
    const champsClics = Object.keys(liens[0]).filter((k) => /click|stat|visit/i.test(k) && k !== 'clicksLimit');
    L.push(champsClics.length ? `✅ Champs liés aux clics : ${champsClics.join(', ')}` : '❌ Aucun champ de nombre de clics dans la liste (clicksLimit n’est qu’une limite).');
    for (const l of liens.slice(0, 10)) {
      L.push(`  /${l.path} · id \`${l.id}\` · idString \`${l.idString}\`${champsClics.map((k) => ` · ${k}=${JSON.stringify(l[k])}`).join('')}`);
    }
  } else L.push(brut(liste.texte));

  // 3. Statistiques, toutes les méthodes, sur le premier lien de VA présent dans la liste (sinon le premier lien)
  const chemins = new Set(Object.values(liensVA).map((i) => { try { return new URL(i.lien).pathname.slice(1); } catch { return ''; } }));
  const cible = liens.find((l) => chemins.has(l.path)) || liens[0];
  if (!cible) return L.join('\n');
  const ids = [...new Set([cible.id, cible.idString].filter(Boolean).map(String))];
  L.push(`\n**3. Statistiques du lien /${cible.path}** (période « total »)`);
  for (const hote of HOTES_LINK_CLICKS) {
    const u = `${hote}/statistics/domain/${d.id}/link_clicks?ids=${encodeURIComponent(ids.join(','))}`;
    ligne('GET', u, await appel('GET', u));
  }
  for (const id of ids) {
    for (const hote of ['https://statistics.short.io', 'https://api-v2.short.io']) {
      const u = `${hote}/statistics/link/${encodeURIComponent(id)}?period=total&tz=${encodeURIComponent(cfg.fuseau)}`;
      ligne('GET', u, await appel('GET', u));
    }
    for (const hote of ['https://statistics.short.io', 'https://api-v2.short.io']) {
      const u = `${hote}/statistics/link/${encodeURIComponent(id)}`;
      ligne('POST', u, await appel('POST', u, { period: 'total', tz: cfg.fuseau }), { period: 'total' });
    }
  }
  for (const hote of ['https://statistics.short.io', 'https://api-v2.short.io']) {
    const u = `${hote}/statistics/domain/${d.id}`;
    ligne('POST', u, await appel('POST', u, { period: 'total', tz: cfg.fuseau, skipTops: true }), { period: 'total' });
  }
  for (const hote of ['https://statistics.short.io', 'https://api-v2.short.io']) {
    const u = `${hote}/statistics/domain/${d.id}/last_clicks`;
    ligne('POST', u, await appel('POST', u, { period: 'last7', limit: 2 }), { period: 'last7', limit: 2 });
  }
  return L.join('\n');
}

// /reparer-liens : vérifie le lien de chaque VA sur le domaine SHORTIO_DOMAIN. S'il n'y existe pas, en crée un
// nouveau (même clé, donc l'invitation Telegram et les abonnés sont gardés) et prévient le VA dans son salon privé.
// Teste aussi l'API de statistiques sur chaque lien. Renvoie le rapport à afficher.
async function reparerLiens(guild) {
  const domaines = [...new Set(cfg.modeles.map((m) => m.shortioDomain).filter(Boolean))];
  const salons = await guild.channels.fetch();
  const lignes = [`🔧 **Réparation des liens** — domaine${domaines.length > 1 ? 's' : ''} ${domaines.map((d) => `\`${d}\``).join(', ')}`];
  let ok = 0, recrees = 0, problemes = 0, numerosVus = false;

  const testerStats = async (lien, oublierId = true) => {
    if (oublierId) idsShortio.delete(lien);
    try {
      const s = await statsShortio(lien, { period: 'total', skipTops: true });
      return `📊 stats ✅ (${Number(s.totalClicks) || 0} clics au total${statsParDomaineSeulement ? ', via les stats du domaine' : ''})`;
    } catch (e) { return `📊 stats ❌ ${e.message}`; }
  };

  for (const [cle, info] of Object.entries({ ...liensVA })) {
    const [idDiscord, marche = 'US'] = cle.split(':');
    const nom = info.nom ? nomAvecModele(cle, info) : idDiscord;
    const domaine = modeleNum(modeleDeCle(cle)).shortioDomain; // domaine du modèle de ce lien
    let raison = null;
    let hote = '';
    try { hote = new URL(info.lien).hostname.toLowerCase(); } catch { raison = 'lien illisible'; }
    if (!raison && hote !== domaine) raison = `lien sur un autre domaine (${hote})`;
    let majId = '';
    if (!raison) {
      const u = new URL(info.lien);
      const r = await fetch(`https://api.short.io/links/expand?domain=${encodeURIComponent(domaine)}&path=${encodeURIComponent(u.pathname.slice(1))}`,
        { headers: { authorization: cfg.shortioKey, accept: 'application/json' } }).catch((e) => ({ status: 0, message: e.message }));
      if (r.status === 404) raison = 'absent du compte Short.io';
      else if (r.status !== 200) {
        problemes++;
        lignes.push(`⚠️ **${nom}** — ${info.lien} : vérification impossible (Short.io a répondu ${r.status || r.message}), rien n’est changé`);
        continue;
      } else {
        const d = await r.json().catch(() => ({}));
        if (!numerosVus) {
          // Une seule fois : numéro du domaine vu par le compte vs celui du lien (doivent être identiques)
          numerosVus = true;
          const compteDomaineId = await idDomaine(domaine).catch((e) => `erreur : ${e.message}`);
          lignes.push(`ℹ️ N° du domaine dans le compte : ${compteDomaineId} · n° du domaine des liens : ${d.DomainId ?? '?'}${String(compteDomaineId) === String(d.DomainId) ? ' ✅' : ' ⚠️ différents'}`);
        }
        // Identifiant ACTUEL du lien : remplace l'ancien (en mémoire et dans les données du bot)
        const ids = [...new Set([d.idString, d.id].filter(Boolean).map(String))];
        if (ids.length) {
          const ancienId = liensVA[cle].idShortio || (idsShortio.get(info.lien) || [])[0];
          idsShortio.set(info.lien, ids);
          if (d.idString && liensVA[cle].idShortio !== String(d.idString)) {
            liensVA[cle].idShortio = String(d.idString);
            await sauverLiensVA();
          }
          majId = ancienId && ancienId !== ids[0] ? ` · 🔄 identifiant mis à jour (\`${ancienId}\` → \`${ids[0]}\`)` : ` · id \`${ids[0]}\``;
        }
      }
    }
    if (!raison) {
      ok++;
      lignes.push(`✅ **${nom}** — ${info.lien} existe${majId} · ${await testerStats(info.lien, false)}`);
      continue;
    }

    const membre = await guild.members.fetch(idDiscord).catch(() => null);
    if (!membre) {
      problemes++;
      lignes.push(`👋 **${nom}** — ${raison}, mais il a quitté le serveur : ignoré`);
      continue;
    }
    const ancien = info.lien;
    idsShortio.delete(ancien);
    const { lien } = await obtenirLienDuVA(membre, marche, true, modeleDeCle(cle)).catch((e) => ({ lien: null, erreur: e.message }));
    if (!lien) {
      problemes++;
      lignes.push(`❌ **${nom}** — ${raison} : création du nouveau lien impossible (voir les journaux Railway)`);
      continue;
    }
    recrees++;
    const salon = salons.find((s) => s?.topic === `accueil:${idDiscord}`);
    let avis = '⚠️ salon privé introuvable, préviens-le toi-même';
    if (salon) {
      avis = await salon.send({
        content: `${membre} 🔗 **Ton lien tracking a changé !**\nVoici ton nouveau lien : ${lien}\n` +
          '👉 Remplace l’ancien partout (bio, story, posts) **dès maintenant** : l’ancien ne compte plus tes clics.',
        allowedMentions: { users: [membre.id] },
      }).then(() => `VA prévenu dans ${salon}`).catch((e) => `⚠️ message non envoyé (${e.message})`);
    }
    lignes.push(`🆕 **${nom}** — ${raison} (${ancien}) → nouveau lien ${lien} · ${avis} · ${await testerStats(lien)}`);
  }

  if (!Object.keys(liensVA).length) lignes.push('_Aucun VA n’a encore de lien._');
  lignes.push(`\n**Résultat :** ${ok} lien(s) OK · ${recrees} recréé(s) · ${problemes} à regarder`);
  return lignes.join('\n');
}

// periode : 'today' (aujourd'hui), 'yesterday' (hier) ou 'total' (depuis la création), dans le fuseau du bot,
// ou { period: 'custom', startDate: 'aaaa-mm-jj', endDate: 'aaaa-mm-jj' } (date de fin EXCLUE par Short.io)
// Les faux clics repérés par le radar (VPN/serveur, clic répété, provenance, ordinateur) sont retirés des
// clics éligibles : retires = combien. Si le radar est indisponible, retires = null et rien n'est retiré.
// Dernier recours : /statistics/domain/{id}/link_clicks?ids=… ne donne que le NOMBRE TOTAL de clics par lien
// (ni humain/robot, ni pays). Essayé sur api-v2.short.io puis statistics.short.io, avec chaque identifiant du lien.
const HOTES_LINK_CLICKS = ['https://api-v2.short.io', 'https://statistics.short.io'];
let hoteLinkClicks = null;
async function clicsSimples(lien, corpsPeriode) {
  const domaine = await idDomaine(new URL(lien).hostname);
  const ids = await idDuLien(lien);
  const params = new URLSearchParams();
  const p = corpsPeriode.period;
  if (p === 'today') { params.set('startDate', jourDecale(0).ymd); params.set('endDate', jourDecale(1).ymd); }
  else if (p === 'yesterday') { params.set('startDate', jourDecale(-1).ymd); params.set('endDate', jourDecale(0).ymd); }
  else if (p === 'custom') { params.set('startDate', corpsPeriode.startDate); params.set('endDate', corpsPeriode.endDate); }
  let derniere;
  for (const hote of hoteLinkClicks ? [hoteLinkClicks] : HOTES_LINK_CLICKS) {
    for (const id of ids) {
      const q = new URLSearchParams(params);
      q.set('ids', id);
      const r = await fetch(`${hote}/statistics/domain/${domaine}/link_clicks?${q}`, { headers: { authorization: cfg.shortioKey, accept: 'application/json' } });
      if (r.ok) {
        const d = await r.json();
        const n = Number(d[id] ?? Object.values(d)[0] ?? 0) || 0;
        if (hoteLinkClicks !== hote) console.log(`📊 Statistiques Short.io : link_clicks marche sur ${hote} (totaux seulement)`);
        hoteLinkClicks = hote;
        return n;
      }
      const detail = (await r.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 120);
      derniere = Object.assign(new Error(`link_clicks ${hote} : ${r.status}${detail ? ` ${detail}` : ''}`), { status: r.status });
    }
  }
  throw derniere;
}

let filtreEnPanneJusqua = 0;   // demande filtrée (POST) en panne : on passe par la répartition par pays du GET
let totauxSeulementJusqua = 0; // quand seul link_clicks marche : on ne retente le détail qu'une fois par heure
async function chiffresDuLien(lien, periode) {
  const corpsPeriode = typeof periode === 'string' ? { period: periode } : periode;
  let tous;
  try {
    if (Date.now() < totauxSeulementJusqua) throw Object.assign(new Error('statistiques détaillées refusées'), { status: 404 });
    tous = await statsShortio(lien, { ...corpsPeriode, skipTops: true });
  } catch (e) {
    if (e.status !== 404 || e.introuvable) throw e;
    // Statistiques détaillées refusées : on prend le total simple. Sans humain/robot ni pays, tous les clics
    // sont comptés comme éligibles, et le résultat est marqué « non filtré » partout où il est affiché.
    let n;
    try { n = await clicsSimples(lien, corpsPeriode); } catch (e2) {
      throw Object.assign(new Error(`${e.message} · ${e2.message}`), { status: e.status });
    }
    if (Date.now() >= totauxSeulementJusqua) totauxSeulementJusqua = Date.now() + 3_600_000;
    return { total: n, humains: n, bots: 0, eligibles: n, nonEligibles: 0, retires: null, pays: [], nonFiltre: true };
  }
  const total = Number(tous.totalClicks) || 0;
  const humains = Math.min(Number(tous.humanClicks) || 0, total);
  let eligiblesShortio = 0;
  let pays = [];
  if (humains > 0 && cfg.paysEligibles.length) {
    let elig;
    let filtreOk = Date.now() >= filtreEnPanneJusqua;
    try {
      if (!filtreOk) throw new Error('filtre en panne depuis peu');
      elig = await statsShortio(lien, { ...corpsPeriode, include: { human: true, countries: cfg.paysEligibles } });
      eligiblesShortio = Math.min(Number(elig.humanClicks) || 0, humains);
    } catch (e) {
      if (filtreOk) filtreEnPanneJusqua = Date.now() + 3_600_000; // on ne retente le filtre qu'une fois par heure
      // L'offre gratuite de Short.io refuse les statistiques filtrées (réponse 404) :
      // on prend la répartition par pays des statistiques simples, plafonnée aux clics humains.
      console.warn(`Stats filtrées refusées par Short.io (${e.message}) : répartition par pays simple pour ${lien}`);
      filtreOk = false;
      elig = await statsShortio(lien, corpsPeriode);
    }
    if (!filtreOk) {
      const somme = (elig.country || [])
        .filter((p) => cfg.paysEligibles.includes(String(p.country).toUpperCase()))
        .reduce((t, p) => t + (Number(p.score) || 0), 0);
      eligiblesShortio = Math.min(somme, humains);
    }
    pays = (elig.country || [])
      .filter((p) => cfg.paysEligibles.includes(String(p.country).toUpperCase()) && Number(p.score) > 0)
      .sort((a, b) => b.score - a.score)
      .map((p) => `${p.countryName || p.country} (${String(p.country).toUpperCase()}) : ${p.score}`);
  }
  let retires = 0;
  if (eligiblesShortio > 0) {
    try {
      const s = (await radarPeriode(corpsPeriode)).get(new URL(lien).pathname);
      retires = Math.min(s?.fauxPayes || 0, eligiblesShortio);
    } catch (e) {
      retires = null;
      signalerRadarIndisponible(e);
    }
  }
  const eligibles = eligiblesShortio - (retires || 0);
  return { total, humains, bots: total - humains, eligibles, nonEligibles: humains - eligiblesShortio, retires, pays };
}

function montant(clicsEligibles) {
  return `$${(clicsEligibles * cfg.prixParClic).toFixed(2)}`;
}

// ---------- Radar des faux clics : ne payer que les vrais clics ----------
// Ce que Short.io donne (API « last_clicks », clic par clic) : date, lien, IP, pays, ville, système (Android,
// iOS, Windows…), navigateur, provenance (site d'où vient le clic) et « humain ou robot ». PAS le « user agent »
// complet (on ne voit donc pas si le clic vient de l'appli Instagram elle-même). Offre gratuite : 1000 clics par
// demande (le bot lit page par page) et pas de filtre côté Short.io (le bot trie lui-même par lien).
// Le réseau de chaque IP (ASN : Orange, Free, M247, OVH…) vient du service gratuit de Team Cymru, par DNS.
// Un clic est FAUX si : pays non éligible, VPN/serveur, provenance hors Instagram/Facebook/Threads, clic répété
// (même IP + même appareil sur le même lien en moins de 24 h), ou trop de clics d'ordinateur chez ce VA.
// Les robots (aperçus de lien) ne sont jamais comptés comme des visites, ni payés.
const FICHIER_RESEAUX = path.join(DOSSIER_DONNEES, 'radar-reseaux.json');
const FICHIER_AVERTISSEMENTS = path.join(DOSSIER_DONNEES, 'radar-avertissements.json');
const FICHIER_RAPPORTS = path.join(DOSSIER_DONNEES, 'radar-rapports.json');
const reseauxConnus = chargerJson(FICHIER_RESEAUX, {});              // bloc d'IP -> { asn, nom, pays, date }
const avertissementsRadar = chargerJson(FICHIER_AVERTISSEMENTS, {}); // idDiscord -> date du dernier MP
const rapportsRadar = chargerJson(FICHIER_RAPPORTS, { semaines: [] }); // résumés des rapports du dimanche
let reseauxModifies = false;

// Réseaux de serveurs, d'hébergeurs et de VPN : un vrai fan sur son téléphone n'en vient pas
const RESEAUX_SERVEURS = [
  [/FACEBOOK/i, 'Facebook (robot Meta)'], [/M247/i, 'M247'], [/\bOVH/i, 'OVH'], [/AMAZON|\bAWS\b/i, 'Amazon AWS'],
  [/GOOGLE/i, 'Google Cloud'], [/DIGITALOCEAN/i, 'DigitalOcean'], [/MICROSOFT/i, 'Microsoft Azure'], [/HETZNER/i, 'Hetzner'],
  [/LINODE/i, 'Linode'], [/VULTR|CHOOPA|CONSTANT COMPANY/i, 'Vultr'], [/ORACLE/i, 'Oracle Cloud'],
  [/DATACAMP|CDN77/i, 'Datacamp (VPN)'], [/LEASEWEB/i, 'Leaseweb'], [/CONTABO/i, 'Contabo'], [/HOSTINGER/i, 'Hostinger'],
  [/SCALEWAY|ONLINE S\.?A\.?S/i, 'Scaleway'], [/IONOS/i, 'IONOS'], [/ALIBABA|ALICLOUD/i, 'Alibaba Cloud'],
  [/TENCENT/i, 'Tencent Cloud'], [/HUAWEI.?CLOUD/i, 'Huawei Cloud'], [/PACKETHUB|TEFINCOM/i, 'NordVPN'],
  [/31173 SERVICES|MULLVAD/i, 'Mullvad VPN'], [/PROTON/i, 'Proton VPN'], [/CLOUVIDER/i, 'Clouvider'],
  [/DATAPACKET|CDNEXT/i, 'DataPacket (VPN)'], [/ZENLAYER/i, 'Zenlayer'], [/G-?CORE/i, 'G-Core'], [/PSYCHZ/i, 'Psychz'],
  [/QUADRANET/i, 'QuadraNet'], [/COLOCROSSING/i, 'ColoCrossing'], [/HIVELOCITY/i, 'Hivelocity'], [/TZULO/i, 'Tzulo'],
  [/XTOM/i, 'xTom'], [/WORLDSTREAM/i, 'WorldStream'], [/NFORCE/i, 'NForce'], [/SERVERIUS/i, 'Serverius'],
  [/KAMATERA/i, 'Kamatera'], [/HOSTWINDS/i, 'Hostwinds'], [/RACKNERD/i, 'RackNerd'], [/FRANTECH|BUYVM/i, 'BuyVM'],
  [/PERFORMIVE/i, 'Performive'], [/HOSTROYALE/i, 'HostRoyale'], [/IPXO/i, 'IPXO'], [/MELBICOM/i, 'Melbicom'],
  [/HOSTING|DATACENTER|DATA CENTER|\bVPS\b|SERVERS?\b|COLOCATION/i, null], // null : on affiche le nom du réseau
];
const OS_ORDINATEUR = /^(windows|mac|os x|linux|ubuntu|chrome ?os|fedora|debian)/i;
const PROVENANCES_OK = /(^|\.)(instagram\.com|facebook\.com|fb\.com|fb\.me|threads\.net|threads\.com|messenger\.com)$/i;

// Short.io donne le pays en toutes lettres (« United States ») : on retrouve le code (US)
const NOMS_PAYS_EN = new Intl.DisplayNames(['en'], { type: 'region' });
const NOMS_PAYS_FR = new Intl.DisplayNames(['fr'], { type: 'region' });
const CODE_DU_PAYS = new Map(Object.entries({
  'united states of america': 'US', 'great britain': 'GB', england: 'GB', 'czech republic': 'CZ', turkey: 'TR',
  'russian federation': 'RU', 'hong kong': 'HK', macao: 'MO', macau: 'MO', 'viet nam': 'VN', 'ivory coast': 'CI',
  "cote d'ivoire": 'CI', 'democratic republic of the congo': 'CD', 'republic of the congo': 'CG', 'south korea': 'KR',
}));
for (let a = 65; a <= 90; a++) {
  for (let b = 65; b <= 90; b++) {
    const code = String.fromCharCode(a, b);
    try { // on ignore les anciens codes (FX France métropolitaine, DD Allemagne de l'Est…)
      if (Intl.getCanonicalLocales(`und-${code}`)[0] !== `und-${code}`) continue;
      const nom = NOMS_PAYS_EN.of(code)?.toLowerCase();
      if (nom && nom !== code.toLowerCase() && !CODE_DU_PAYS.has(nom)) CODE_DU_PAYS.set(nom, code);
    } catch { /* code inexistant */ }
  }
}
function codePays(pays) {
  const v = String(pays || '').trim();
  return /^[a-z]{2}$/i.test(v) ? v.toUpperCase() : CODE_DU_PAYS.get(v.toLowerCase()) || null;
}
function paysEnFrancais(code, brut) {
  try { return code ? NOMS_PAYS_FR.of(code) : brut || 'pays inconnu'; } catch { return brut || code; }
}

function avecDelai(promesse, ms) {
  return Promise.race([promesse, new Promise((_, rejeter) => setTimeout(() => rejeter(new Error('délai dépassé')), ms))]);
}
// IPv6 écrite en entier, chiffre par chiffre (format demandé par le DNS de Team Cymru)
function chiffresIPv6(ip) {
  const [gauche, droite = ''] = ip.split('::');
  const a = gauche ? gauche.split(':') : [];
  const b = droite ? droite.split(':') : [];
  const groupes = ip.includes('::') ? [...a, ...Array(8 - a.length - b.length).fill('0'), ...b] : a;
  return groupes.map((g) => g.padStart(4, '0')).join('').split('');
}

// Réseau (ASN) d'une IP, gardé en mémoire 30 jours par bloc d'adresses. null si inconnu.
// Pour les visiteurs européens, Short.io masque la fin de l'IP : on ne cherche pas leur réseau.
async function reseauDe(ip) {
  const v4 = /^\d+\.\d+\.\d+\.\d+$/.test(ip || '');
  if (!ip || (!v4 && !/^[\da-f:]+$/i.test(ip)) || /\.0\.0$/.test(ip)) return null;
  const bloc = v4 ? ip.split('.').slice(0, 3).join('.') : chiffresIPv6(ip).slice(0, 12).join('');
  const connu = reseauxConnus[bloc];
  if (connu && Date.now() - Date.parse(connu.date) < 30 * 86_400_000) return connu;
  try {
    const question = v4
      ? `${ip.split('.').reverse().join('.')}.origin.asn.cymru.com`
      : `${chiffresIPv6(ip).reverse().join('.')}.origin6.asn.cymru.com`;
    const [origine] = await avecDelai(dns.resolveTxt(question), 4000);
    const [asn, , pays] = origine.join('').split('|').map((s) => s.trim());
    const numero = asn.split(' ')[0];
    const [description] = await avecDelai(dns.resolveTxt(`AS${numero}.asn.cymru.com`), 4000);
    const r = { asn: numero, nom: description.join('').split('|').pop().trim(), pays, date: new Date().toISOString() };
    reseauxConnus[bloc] = r;
    reseauxModifies = true;
    return r;
  } catch {
    return connu || null;
  }
}

// Nom à afficher si ce réseau est un serveur / VPN, sinon null
function reseauServeur(reseau) {
  if (!reseau?.nom) return null;
  const supp = cfg.radarReseauxSuspects.find((mot) => reseau.nom.toLowerCase().includes(mot.toLowerCase()));
  if (supp) return supp;
  const trouve = RESEAUX_SERVEURS.find(([motif]) => motif.test(reseau.nom));
  if (!trouve) return null;
  // « M247 - M247 Europe SRL, RO » → « M247 Europe SRL »
  return trouve[1] || reseau.nom.split(' - ').pop().replace(/,\s*[A-Z]{2}$/, '').trim();
}

// Identifiant Short.io d'un domaine (par défaut SHORTIO_DOMAIN ; chaque modèle peut avoir le sien)
const idsDomainesShortio = new Map(); // nom de domaine -> identifiant
async function idDomaine(hote = cfg.shortioDomain || new URL(Object.values(liensVA)[0]?.lien || 'https://x').hostname) {
  if (idsDomainesShortio.has(hote)) return idsDomainesShortio.get(hote);
  const domaines = await appelShortio('https://api.short.io/api/domains');
  const d = domaines.find((x) => x.hostname === hote);
  if (!d) throw new Error(`domaine ${hote} introuvable dans Short.io`);
  idsDomainesShortio.set(hote, d.id);
  return d.id;
}

// Tous les clics bruts du domaine sur la période (page par page : 1000 au plus par page avec l'offre gratuite)
async function telechargerClics(corpsPeriode) {
  const domaine = await idDomaine();
  const clics = new Map();
  let avant = null;
  for (let page = 0; page < 50; page++) {
    const r = await fetch(`${HOTE_STATS}/statistics/domain/${domaine}/last_clicks`, {
      method: 'POST',
      headers: { authorization: cfg.shortioKey, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ tz: cfg.fuseau, ...corpsPeriode, limit: 1000, ...(avant && { beforeDate: avant }) }),
    });
    if (!r.ok) throw Object.assign(new Error(`Short.io (clics détaillés) a répondu ${r.status}`), { status: r.status });
    const lot = await r.json();
    const avantLot = clics.size;
    for (const c of lot) clics.set(`${c.dt}|${c.ip}|${c.path}`, c); // les pages se chevauchent d'un clic
    if (lot.length < 1000 || clics.size === avantLot) break;
    avant = lot.reduce((min, c) => (Date.parse(c.dt) < Date.parse(min) ? c.dt : min), lot[0].dt);
  }
  return [...clics.values()];
}

function statsRadarVides() {
  return { visites: 0, robots: 0, vrais: 0, faux: 0, fauxPayes: 0, raisons: {} };
}
function noterFaux(s, raison, detail, payable) {
  s.faux++;
  if (payable) s.fauxPayes++; // aurait été payé sans le radar (pays éligible)
  const r = (s.raisons[raison] ||= { n: 0, details: {} });
  r.n++;
  if (detail) r.details[detail] = (r.details[detail] || 0) + 1;
}

// Classe chaque clic humain : vrai ou faux (avec la raison). Renvoie chemin du lien ("/abc") -> statistiques.
async function analyserClics(clics) {
  const humains = clics.filter((c) => c.human);
  const reseaux = new Map();
  for (const ip of new Set(humains.map((c) => c.ip).filter(Boolean))) reseaux.set(ip, await reseauDe(ip));
  if (reseauxModifies) {
    reseauxModifies = false;
    await sauverJson(FICHIER_RESEAUX, reseauxConnus);
  }
  const parLien = new Map();
  const vus = new Map();   // chemin -> (personne -> moment du dernier clic compté)
  const vrais = new Map(); // chemin -> clics vrais (pour la règle « ordinateur »)
  for (const c of [...clics].sort((a, b) => Date.parse(a.dt) - Date.parse(b.dt))) {
    if (!parLien.has(c.path)) { parLien.set(c.path, statsRadarVides()); vus.set(c.path, new Map()); vrais.set(c.path, []); }
    const s = parLien.get(c.path);
    if (!c.human) { s.robots++; continue; }
    s.visites++;
    const code = codePays(c.country);
    const paysOk = Boolean(code && cfg.paysEligibles.includes(code));
    const serveur = reseauServeur(reseaux.get(c.ip));
    const hote = String(c.refhost || '').toLowerCase();
    let raison = null;
    let detail = null;
    if (!paysOk) { raison = 'pays'; detail = paysEnFrancais(code, c.country); }
    else if (serveur) { raison = 'serveur'; detail = `${serveur}, ${paysEnFrancais(code, c.country)}`; }
    else if (hote ? !PROVENANCES_OK.test(hote) : !/instagram|facebook|threads|messenger/i.test(c.social || '') && !cfg.radarProvenanceVide) {
      raison = 'provenance';
      detail = hote || 'lien ouvert directement';
    } else {
      const personne = [c.ip, c.os, c.browser, c.city].join('|');
      const dernier = vus.get(c.path).get(personne);
      if (dernier && Date.parse(c.dt) - dernier < 24 * 3_600_000) raison = 'repete';
      else vus.get(c.path).set(personne, Date.parse(c.dt));
    }
    if (raison) noterFaux(s, raison, detail, paysOk);
    else vrais.get(c.path).push(c);
  }
  // Trop de clics d'ordinateur (au moins 3, et plus de RADAR_MAX_ORDINATEUR %) : ceux-là ne comptent pas
  for (const [chemin, s] of parLien) {
    const liste = vrais.get(chemin);
    const pc = liste.filter((c) => OS_ORDINATEUR.test(c.os || ''));
    if (pc.length >= 3 && pc.length * 100 > liste.length * cfg.radarMaxOrdinateur) {
      for (let i = 0; i < pc.length; i++) noterFaux(s, 'ordinateur', null, true);
      s.vrais = liste.length - pc.length;
    } else s.vrais = liste.length;
  }
  return parLien;
}

// Analyse d'une période, gardée 1 minute (un /stats ou un rapport interroge Short.io une seule fois)
const cacheRadar = new Map();
function radarPeriode(corpsPeriode) {
  const cle = JSON.stringify(corpsPeriode);
  const deja = cacheRadar.get(cle);
  if (deja && Date.now() - deja.t < 60_000) return deja.promesse;
  const promesse = telechargerClics(corpsPeriode).then(analyserClics);
  cacheRadar.set(cle, { t: Date.now(), promesse });
  promesse.catch(() => cacheRadar.delete(cle));
  for (const [k, v] of cacheRadar) if (Date.now() - v.t > 600_000) cacheRadar.delete(k);
  return promesse;
}

let dernierAvisRadar = 0;
function signalerRadarIndisponible(e) {
  console.error('Radar des faux clics :', e.message);
  if (Date.now() - dernierAvisRadar < 6 * 3_600_000) return;
  dernierAvisRadar = Date.now();
  log(`⚠️ **Radar des faux clics indisponible** (${e.message}) : les clics sont comptés sans ce contrôle pour le moment.`);
}

const PERIODES_RADAR = {
  today: { titre: 'Aujourd’hui', corps: { period: 'today' } },
  last7: { titre: '7 derniers jours', corps: { period: 'last7' } },
  last30: { titre: '30 derniers jours', corps: { period: 'last30' } },
};
const CATEGORIES_RADAR = [
  ['suspect', '🔴', 'Suspects'], ['surveiller', '🟠', 'À surveiller'], ['suivre', '⚪', 'À suivre'], ['propre', '🟢', 'Propres'],
];

function categorieRadar(s) {
  if (!s.faux) return 'propre';
  if (s.visites < cfg.radarMinVisites) return 'suivre';
  const pct = (s.faux * 100) / s.visites;
  if (pct >= cfg.radarSeuilSuspect) return 'suspect';
  if (pct >= cfg.radarSeuilSurveiller) return 'surveiller';
  return 'propre';
}

const pourcent = (n, sur) => (sur ? Math.round((n * 100) / sur) : 0);

// « 14 via VPN/serveur (M247, Suisse) · 3 clics répétés »
function raisonsEnClair(s) {
  const texte = {
    serveur: (n) => `${n} via VPN/serveur`,
    repete: (n) => `${n} clic${n > 1 ? 's' : ''} répété${n > 1 ? 's' : ''} par la même personne`,
    ordinateur: (n) => `${n} depuis un ordinateur`,
    provenance: (n) => `${n} hors Instagram/Facebook/Threads`,
    pays: (n) => `${n} de pays non éligible${n > 1 ? 's' : ''}`,
  };
  return Object.entries(s.raisons).sort((a, b) => b[1].n - a[1].n).map(([raison, { n, details }]) => {
    const top = Object.entries(details).sort((a, b) => b[1] - a[1]);
    const precision = top.slice(0, 2).map(([d, k]) => (top.length > 1 ? `${d} : ${k}` : d)).join(' · ') + (top.length > 2 ? ' …' : '');
    return texte[raison](n) + (precision ? ` (${precision})` : '');
  }).join(' · ');
}

// Rapport du radar pour une période : { embed, vas } (vas : une ligne par VA avec sa catégorie)
async function rapportRadar(choix) {
  const p = PERIODES_RADAR[choix] || PERIODES_RADAR.last7;
  const analyse = await radarPeriode(p.corps);
  const vas = Object.entries(liensVA).map(([cle, info]) => {
    const s = analyse.get(new URL(info.lien).pathname) || statsRadarVides();
    return { id: cle.split(':')[0], nom: nomAvecModele(cle, info), s, categorie: categorieRadar(s) };
  });
  const somme = (champ) => vas.reduce((t, v) => t + v.s[champ], 0);
  const [visites, vrais, faux, robots] = ['visites', 'vrais', 'faux', 'robots'].map(somme);
  const nb = (cat) => vas.filter((v) => v.categorie === cat).length;
  const lignes = [
    `👀 Visites : **${visites}** · ✅ Vrais clics : **${vrais}** · ❌ Faux clics : **${faux} (${pourcent(faux, visites)} %)**`,
    CATEGORIES_RADAR.map(([cat, emoji, nom]) => `${emoji} ${nom} : **${nb(cat)}**`).join(' · '),
  ];
  if (robots) lignes.push(`_🤖 ${robots} robot${robots > 1 ? 's' : ''} (aperçus de lien) ignoré${robots > 1 ? 's' : ''}, jamais payé${robots > 1 ? 's' : ''}._`);
  for (const [cat, emoji, nom] of CATEGORIES_RADAR.slice(0, 3)) {
    const groupe = vas.filter((v) => v.categorie === cat).sort((a, b) => b.s.faux - a.s.faux);
    if (!groupe.length) continue;
    lignes.push('', `${emoji} **${nom.toUpperCase()}**`);
    for (const v of groupe) {
      lignes.push(`**${v.nom}** — ✅ ${v.s.vrais} · ❌ ${v.s.faux} (${pourcent(v.s.faux, v.s.visites)} %) · 💰 ${montant(v.s.vrais)}`);
      lignes.push(`↳ ${raisonsEnClair(v.s)}`);
    }
  }
  const propres = vas.filter((v) => v.categorie === 'propre').sort((a, b) => b.s.vrais - a.s.vrais);
  if (propres.length) {
    lignes.push('', `🟢 **PROPRES** : ` + propres.map((v) => (v.s.visites
      ? `${v.nom} ✅ ${v.s.vrais}${v.s.faux ? ` ❌ ${v.s.faux}` : ''} · ${montant(v.s.vrais)}`
      : `${v.nom} (aucune visite)`)).join(' — '));
  }
  if (!vas.length) lignes.push('', '_Aucun VA n’a encore de lien tracking._');
  let description = lignes.join('\n');
  if (description.length > 4000) description = description.slice(0, 3990) + '\n…';
  const embed = new EmbedBuilder()
    .setColor(nb('suspect') ? 0xed4245 : nb('surveiller') ? 0xf0a020 : 0x57f287)
    .setTitle(`📡 Radar des faux clics — ${p.titre}`)
    .setDescription(description)
    .setFooter({ text: `💰 ${montant(1).replace('$', '')} $ par vrai clic · 🔴 dès ${cfg.radarSeuilSuspect} % de faux · 🟠 dès ${cfg.radarSeuilSurveiller} % · ⚪ moins de ${cfg.radarMinVisites} visites · ${new Date().toLocaleTimeString('fr-FR', { timeZone: cfg.fuseau, hour: '2-digit', minute: '2-digit' })}` });
  return { embed, vas, totaux: { visites, vrais, faux, robots } };
}

function boutonsRadar(actif) {
  return new ActionRowBuilder().addComponents(Object.entries(PERIODES_RADAR).map(([choix, p]) =>
    new ButtonBuilder().setCustomId(`radar:${choix}`).setLabel(p.titre === '7 derniers jours' ? '7 jours' : p.titre === '30 derniers jours' ? '30 jours' : p.titre)
      .setStyle(choix === actif ? ButtonStyle.Primary : ButtonStyle.Secondary)));
}

// Rapport du dimanche soir dans #bot-admin (+ message privé aux suspects si RADAR_AVERTIR_VA=oui)
async function rapportRadarHebdo() {
  const { embed, vas, totaux } = await rapportRadar('last7');
  const ch = await client.channels.fetch(cfg.logChannelId);
  await ch.send({ content: '📡 **Rapport de la semaine**', embeds: [embed], components: [boutonsRadar('last7')], allowedMentions: { parse: [] } });
  rapportsRadar.semaines = [...rapportsRadar.semaines, {
    date: new Date().toISOString(), ...totaux,
    vas: vas.map((v) => ({ id: v.id, nom: v.nom, categorie: v.categorie, visites: v.s.visites, vrais: v.s.vrais, faux: v.s.faux })),
  }].slice(-26);
  await sauverJson(FICHIER_RAPPORTS, rapportsRadar);
  if (!cfg.radarAvertirVA) return;
  const avertis = [];
  for (const v of vas.filter((x) => x.categorie === 'suspect')) {
    if (Date.now() - Date.parse(avertissementsRadar[v.id] || 0) < 6 * 86_400_000) continue;
    try {
      const user = await client.users.fetch(v.id);
      await user.send(`⚠️ Bonjour ${v.nom},\nnotre contrôle qualité a repéré beaucoup de clics non valables sur ton lien cette semaine ` +
        `(**${v.s.faux}** sur ${v.s.visites} visites). Ces clics ne sont **pas payés**.\n` +
        'Partage ton lien uniquement sur Instagram, Facebook ou Threads, auprès de vrais abonnés : pas de VPN, pas de clics automatiques, pas de clics répétés.\n' +
        'Si tu penses que c’est une erreur, parles-en à un admin.');
      avertissementsRadar[v.id] = new Date().toISOString();
      avertis.push(`${v.nom} ✅`);
    } catch {
      avertis.push(`${v.nom} ❌ (messages privés fermés)`);
    }
  }
  if (avertis.length) {
    await sauverJson(FICHIER_AVERTISSEMENTS, avertissementsRadar);
    await log(`📩 Avertissement du radar envoyé en privé : ${avertis.join(', ')}`);
  }
}

function beaucoupDeBots({ humains, bots }) {
  return bots >= SEUIL_BOTS && bots >= humains;
}

function dateFr(moment) {
  return new Date(moment).toLocaleDateString('fr-FR', { timeZone: cfg.fuseau });
}

// Date du jour décalée (-1 = hier), dans le fuseau du bot
function dateEnDecalage(jours) {
  const [j, m, a] = dateFr(Date.now()).split('/').map(Number);
  return new Date(Date.UTC(a, m - 1, j + jours, 12)).toLocaleDateString('fr-FR', { timeZone: 'UTC' });
}

// Découpe un long texte en messages de moins de 2000 caractères (limite de Discord),
// sans couper un bloc (paragraphe) en deux quand c'est possible
function decouperMessage(texte, max = 1900) {
  const morceaux = [];
  let courant = '';
  const ajouter = (bout, sep) => {
    if (courant && (courant + sep + bout).length > max) { morceaux.push(courant); courant = bout; }
    else courant = courant ? courant + sep + bout : bout;
  };
  for (const bloc of texte.split('\n\n')) {
    if (bloc.length <= max) ajouter(bloc, '\n\n');
    else for (const ligne of bloc.split('\n')) ajouter(ligne, '\n');
  }
  if (courant) morceaux.push(courant);
  return morceaux;
}

// periode : 'yesterday' (bilan automatique : journée complète d'hier) ou 'today' (journée en cours)
// avecAbonnes : affiche les abonnés Telegram (seulement pour les admins : /stats, jamais dans #daily-stat)
// Bloc « TOTAL GLOBAL » en bas du daily stat : somme des VA dont les statistiques ont répondu
function totalGlobal(ok) {
  const somme = (champ) => ok.reduce((t, r) => t + (Number(r.j[champ]) || 0), 0);
  const eligibles = somme('eligibles');
  return [
    '────────────────────',
    '📊 **TOTAL GLOBAL**',
    '',
    `👥 Clics humains : **${somme('humains')}**`,
    `✅ Clics éligibles : **${eligibles}**`,
    `❌ Clics non éligibles : **${somme('nonEligibles')}**`,
    `💰 Total à payer : **${montant(eligibles)}**`,
  ].join('\n');
}

async function bilanClics(periode = 'today',{ avecAbonnes = false, finDeJournee = false } = {}) {
  const jour = periode === 'yesterday' ? dateEnDecalage(-1) : dateEnDecalage(0);
  const mention = periode !== 'today' ? '' : finDeJournee ? ` _(arrêté à ${heureLisible(cfg.heureDailyStat)})_` : ' _(journée en cours)_';
  const titre = `📊 **DAILY STAT — ${jour}**${mention}`;
  if (!cfg.shortioKey) return `${titre}\n⚠️ Short.io n’est pas configuré (SHORTIO_API_KEY vide dans .env).`;
  const entrees = Object.entries(liensVA);
  if (!entrees.length) return `${titre}\n_Aucun VA n’a encore de lien personnel : il est créé la première fois qu’il clique sur « Je veux poster » ou « Reçois mon lien tracking »._`;

  const resultats = [];
  for (const [cle, info] of entrees) { // un lien après l'autre, pour ne pas surcharger l'API
    const marche = cle.split(':')[1] || '?';
    try {
      const j = await chiffresDuLien(info.lien, periode);
      const d = await chiffresDuLien(info.lien, 'total');
      // Le total de Short.io a parfois quelques heures de retard : il ne peut pas être plus petit que le jour
      d.eligibles = Math.max(d.eligibles, j.eligibles);
      resultats.push({ cle, info: { ...info, nom: nomAvecModele(cle, info) }, marche, j, d });
    } catch (e) {
      console.error(`Statistiques Short.io (${info.lien}) :`, e.message);
      // Un 404 ne veut pas forcément dire « lien supprimé » : on vérifie que le lien n'existe vraiment plus
      const supprime = e.status === 404 && (await lienExiste(info.lien)) === false;
      const erreur = supprime
        ? 'son lien a été supprimé dans Short.io, un nouveau sera créé à son prochain clic sur un bouton'
        : `statistiques indisponibles (${e.message})`;
      resultats.push({ cle, info: { ...info, nom: nomAvecModele(cle, info) }, marche, erreur });
    }
  }

  const avecTelegram = avecAbonnes && Boolean(cfg.telegramToken);
  const ok = resultats.filter((r) => !r.erreur).sort((a, b) => b.j.eligibles - a.j.eligibles || b.j.humains - a.j.humains);
  // Format simple pour #daily-stat (posté à 23h30) : les lignes essentielles par VA
  if (finDeJournee) {
    const paysSimple = (p) => p.replace(/^(.*) \(([A-Z]{2})\) : (\d+)$/, '$1 (`$2`) : **$3**');
    const blocsSimples = ok.map(({ info, j }) => [
      `👤 **${info.nom}**`,
      `🔗 \`${new URL(info.lien).pathname}\``,
      `👥 Clics humains : **${j.humains}**`,
      `✅ Clics éligibles : **${j.eligibles}**`,
      `❌ Clics non éligibles : **${j.nonEligibles}**`,
      `💰 Montant : **${montant(j.eligibles)}**`,
      ...(j.pays.length ? [`🌍 Pays éligibles : ${j.pays.map(paysSimple).join(', ')}`] : []),
    ].join('\n'));
    for (const r of resultats.filter((x) => x.erreur)) {
      let chemin = '';
      try { chemin = `\n🔗 \`${new URL(r.info.lien).pathname}\``; } catch {}
      blocsSimples.push(`👤 **${r.info.nom}**${chemin}\n⚠️ Erreur de récupération des statistiques.`);
    }
    return [`📊 **DAILY STAT - ${jour}**`, ...blocsSimples, totalGlobal(ok)].join('\n\n');
  }

  const blocs = ok.map(({ cle, info, marche, j, d }) => {
    const lignes = [
      `👤 **${info.nom}**`,
      `🔗 \`${new URL(info.lien).pathname}\``,
      `👥 Clics humains : **${j.humains}**`,
      `✅ Clics éligibles : **${j.eligibles}**`,
      `❌ Clics non éligibles : **${j.nonEligibles}**`,
      ...(j.retires ? [`🛡️ Faux clics retirés (radar) : **${j.retires}**`] : []),
      `💰 Montant : **${montant(j.eligibles)}**`,
    ];
    if (j.pays.length) lignes.push(`🌍 Pays éligibles : ${j.pays.join(', ')}`);
    if (j.nonFiltre) lignes.push('⚠️ **Total NON filtré** (offre Free de Short.io) : robots et pays non payés inclus');
    else if (j.retires === null) lignes.push('⚠️ Radar des faux clics indisponible : clics non contrôlés');
    // Pas de lignes « Nouveaux abonnés », « Depuis la création » ni « Beaucoup de clics de bots » (demandé)
    return lignes.join('\n');
  });
  for (const r of resultats.filter((x) => x.erreur)) blocs.push(`👤 **${r.info.nom}**\n❓ ${r.erreur}`);

  const pied = [
    totalGlobal(ok),
    `_Tarif : ${montant(1).replace('$', '')} $ par clic éligible (250 clics = ${montant(250)}). Pays éligibles : ${cfg.paysEligibles.join(', ') || 'aucun'}.` +
      ' Seuls les clics humains comptent, d’après Short.io (les clics de bots ne sont jamais payés), moins les faux clics repérés par le radar._',
  ].join('\n');
  return [titre, ...blocs, pied].join('\n\n');
}

// ---------- « Consulter mes clics » : chaque VA voit ses propres chiffres (boutons, réponse visible par lui seul) ----------
// Jour du calendrier (fuseau du bot) décalé de n jours
function jourDecale(n) {
  const [j, m, a] = dateFr(Date.now()).split('/').map(Number);
  const d = new Date(Date.UTC(a, m - 1, j + n, 12));
  return {
    ymd: d.toISOString().slice(0, 10),                                                            // 2026-11-04
    court: d.toLocaleDateString('fr-FR', { timeZone: 'UTC', day: '2-digit', month: '2-digit' }), // 04/11
    depuisLundi: (d.getUTCDay() + 6) % 7,                                                         // lundi = 0
  };
}

function ymd(moment) {
  return new Date(moment).toLocaleDateString('en-CA', { timeZone: cfg.fuseau }); // aaaa-mm-jj
}

// choix : 'today', 'yesterday', 'cycle' (lundi → aujourd'hui) ou 'dernier' (lundi → dimanche précédents)
function periodeClics(choix) {
  const auj = jourDecale(0);
  if (choix === 'yesterday') {
    const h = jourDecale(-1);
    return { titre: `Hier (${h.court})`, corps: { period: 'yesterday' }, debut: h.ymd, fin: h.ymd };
  }
  const lundi = -auj.depuisLundi;
  if (choix === 'cycle') {
    const d = jourDecale(lundi);
    return { titre: `Cycle actuel (lun. ${d.court} → aujourd’hui)`, corps: { period: 'custom', startDate: d.ymd, endDate: jourDecale(1).ymd }, debut: d.ymd, fin: auj.ymd };
  }
  if (choix === 'dernier') {
    const d = jourDecale(lundi - 7);
    const f = jourDecale(lundi - 1);
    return { titre: `Dernier cycle payé (lun. ${d.court} → dim. ${f.court})`, corps: { period: 'custom', startDate: d.ymd, endDate: jourDecale(lundi).ymd }, debut: d.ymd, fin: f.ymd };
  }
  return { titre: `Aujourd’hui (${auj.court})`, corps: { period: 'today' }, debut: auj.ymd, fin: auj.ymd };
}

const CHOIX_CLICS = ['today', 'yesterday', 'cycle', 'dernier'];

// Réponse (visible par le VA seul) avec ses chiffres pour la période choisie, tous marchés confondus
async function mesClics(member, choix, frais = false) {
  const p = periodeClics(choix);
  const cles = Object.keys(liensVA).filter((k) => k.startsWith(`${member.id}:`));
  const actualiser = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`clics:refresh:${choix}`).setLabel('Actualiser').setEmoji('🔄').setStyle(ButtonStyle.Secondary));
  if (!cles.length) {
    return { content: '😕 Tu n’as pas encore de lien tracking : clique sur **« Reçois mon lien tracking »** dans le salon des liens, puis reviens ici.', embeds: [], components: [] };
  }
  const blocs = [];
  let totalEligibles = 0;
  for (const cle of cles) {
    const info = liensVA[cle];
    if (frais) idsShortio.delete(info.lien);
    try {
      const c = await chiffresDuLien(info.lien, p.corps);
      totalEligibles += c.eligibles;
      const lignes = [
        `🔗 **Ton lien${plusieursModeles() ? ` ${modeleNum(modeleDeCle(cle)).nom || `modèle ${modeleDeCle(cle)}`}` : ''}** — \`${new URL(info.lien).pathname}\``,
        `👥 Clics humains : **${c.humains}**`,
        `✅ Clics éligibles : **${c.eligibles}**`,
        `❌ Clics non éligibles : **${c.nonEligibles}**`,
        ...(c.retires ? [`🛡️ Clics non retenus (contrôle qualité) : **${c.retires}**`] : []),
        `💰 Montant : **${montant(c.eligibles)}**`,
      ];
      if (c.pays.length) lignes.push(`🌍 Pays éligibles : ${c.pays.join(', ')}`);
      if (c.nonFiltre) lignes.push('⚠️ Total provisoire : le détail par pays n’est pas disponible pour le moment.');
      // Les abonnés Telegram ne sont pas montrés aux VA (réservés aux admins)
      if (beaucoupDeBots(c)) lignes.push(`⚠️ Beaucoup de clics de bots : ${c.bots}`);
      blocs.push(lignes.join('\n'));
    } catch (e) {
      console.error(`Mes clics (${info.lien}) :`, e.message);
      const supprime = e.status === 404 && (await lienExiste(info.lien)) === false;
      blocs.push(`🔗 **Ton lien**\n❓ ${supprime
        ? 'ton lien a été supprimé dans Short.io : clique sur « Reçois mon lien tracking » pour en avoir un nouveau.'
        : 'statistiques indisponibles pour le moment, réessaie dans quelques minutes.'}`);
    }
  }
  // Le parrainage a son propre salon (boutons « Mes filleuls » et « Réclamer mon bonus »)
  const embed = new EmbedBuilder().setColor(0x5865f2).setTitle(`📊 Mes clics — ${p.titre}`)
    .setDescription(blocs.join('\n\n') + (cles.length > 1 ? `\n\n💵 **Total : ${totalEligibles} clics éligibles · ${montant(totalEligibles)}**` : ''))
    .setFooter({ text: `${montant(1).replace('$', '')} $ par clic éligible · pays : ${cfg.paysEligibles.join(', ')} · clics humains seulement · mis à jour à ${new Date().toLocaleTimeString('fr-FR', { timeZone: cfg.fuseau, hour: '2-digit', minute: '2-digit' })}` });
  return { content: null, embeds: [embed], components: [actualiser] };
}

// ---------- Stat d'une période (semaine, mois…) par VA, pour les admins (#bot-admin le lundi et /stats-va) ----------
const CHOIX_PERIODE_ADMIN = [
  { name: 'Cette semaine (lundi → aujourd’hui)', value: 'cycle' },
  { name: 'Semaine passée (lundi → dimanche)', value: 'dernier' },
  { name: 'Il y a 2 semaines', value: 'avant-derniere' },
  { name: 'Aujourd’hui', value: 'today' },
  { name: 'Hier', value: 'yesterday' },
  { name: 'Ce mois-ci', value: 'mois' },
  { name: 'Mois dernier', value: 'mois-dernier' },
  { name: 'Depuis la création', value: 'total' },
];
function periodeAdmin(choix) {
  const auj = jourDecale(0);
  const lundi = -auj.depuisLundi;
  if (choix === 'avant-derniere') {
    const d = jourDecale(lundi - 14);
    const f = jourDecale(lundi - 8);
    return { titre: `Il y a 2 semaines (lun. ${d.court} → dim. ${f.court})`, corps: { period: 'custom', startDate: d.ymd, endDate: jourDecale(lundi - 7).ymd } };
  }
  if (choix === 'mois' || choix === 'mois-dernier') {
    const [a, m, j] = auj.ymd.split('-').map(Number);
    const debut = new Date(Date.UTC(a, choix === 'mois' ? m - 1 : m - 2, 1));
    const finExclue = choix === 'mois' ? new Date(Date.UTC(a, m - 1, j + 1)) : new Date(Date.UTC(a, m - 1, 1));
    const nomMois = debut.toLocaleDateString('fr-FR', { timeZone: 'UTC', month: 'long', year: 'numeric' });
    return {
      titre: choix === 'mois' ? `Ce mois-ci (${nomMois}, jusqu’à aujourd’hui)` : `Mois dernier (${nomMois})`,
      corps: { period: 'custom', startDate: debut.toISOString().slice(0, 10), endDate: finExclue.toISOString().slice(0, 10) },
    };
  }
  if (choix === 'total') return { titre: 'Depuis la création', corps: { period: 'total' } };
  const p = periodeClics(choix);
  if (choix === 'cycle') p.titre = p.titre.replace('Cycle actuel', 'Cette semaine');
  if (choix === 'dernier') p.titre = p.titre.replace('Dernier cycle payé', 'Semaine passée');
  return p;
}

// Stat de chaque VA (ou d'un seul : idVA) sur la période, au format du daily stat, avec le TOTAL GLOBAL
async function statPeriode(choix, idVA = null) {
  const p = periodeAdmin(choix);
  const titre = `📅 **STAT — ${p.titre}**`;
  if (!cfg.shortioKey) return `${titre}\n⚠️ Short.io n’est pas configuré (SHORTIO_API_KEY vide).`;
  const entrees = Object.entries(liensVA).filter(([cle]) => !idVA || cle.startsWith(`${idVA}:`));
  if (!entrees.length) return `${titre}\n_${idVA ? 'Ce VA n’a pas encore de lien tracking.' : 'Aucun VA n’a encore de lien.'}_`;
  const ok = [];
  const erreurs = [];
  for (const [cle, brut] of entrees) { // un lien après l'autre, pour ne pas surcharger l'API
    const info = { ...brut, nom: nomAvecModele(cle, brut) };
    try { ok.push({ cle, brut, info, j: await chiffresDuLien(info.lien, p.corps) }); } catch (e) {
      console.error(`Stat période (${info.lien}) :`, e.message);
      erreurs.push({ cle, info });
    }
  }
  const chemin = (lien) => { try { return new URL(lien).pathname; } catch { return lien; } };
  const nomDuModele = (cle) => modeleNum(modeleDeCle(cle)).nom || `Modèle ${modeleDeCle(cle)}`;
  const seuil = cfg.seuilPaiement;

  // Le minimum de paiement compte par VA : on additionne ses liens de tous les modèles
  const parVA = new Map(); // idDiscord -> { nom, liens, eligibles, humains, nonEligibles, incomplet }
  for (const r of ok) {
    const id = r.cle.split(':')[0];
    const v = parVA.get(id) || { nom: r.brut.nom, liens: [], eligibles: 0, humains: 0, nonEligibles: 0, incomplet: false };
    v.liens.push(r);
    v.eligibles += r.j.eligibles;
    v.humains += r.j.humains;
    v.nonEligibles += r.j.nonEligibles;
    parVA.set(id, v);
  }
  for (const { cle } of erreurs) { // un lien sans statistiques : le total du VA est peut-être incomplet
    const v = parVA.get(cle.split(':')[0]);
    if (v) v.incomplet = true;
  }
  const vas = [...parVA.values()].sort((a, b) => b.eligibles - a.eligibles || b.humains - a.humains);
  const aPayer = vas.filter((v) => v.eligibles >= seuil);
  const pasPayes = vas.filter((v) => v.eligibles < seuil);

  const bloc = (v) => {
    const lignes = [`👤 **${v.nom}**`];
    if (v.liens.length === 1) {
      const { cle, info, j } = v.liens[0];
      lignes.push(
        `🔗 \`${chemin(info.lien)}\`${plusieursModeles() ? ` — ${nomDuModele(cle)}` : ''}`,
        `👥 Clics humains : **${j.humains}**`,
        `✅ Clics éligibles : **${j.eligibles}**`,
        `❌ Clics non éligibles : **${j.nonEligibles}**`,
        ...(j.pays.length ? [`🌍 Pays éligibles : ${j.pays.join(', ')}`] : []),
        ...(j.nonFiltre ? ['⚠️ Total non filtré (robots et pays non payés inclus)'] : []),
      );
    } else {
      // Plusieurs modèles : une ligne par lien, puis le total qui sert au minimum de paiement
      for (const { cle, info, j } of v.liens) {
        lignes.push(`🔗 \`${chemin(info.lien)}\` — ${nomDuModele(cle)} : 👥 ${j.humains} humain(s) · ✅ **${j.eligibles}** éligible(s) · ❌ ${j.nonEligibles} non éligible(s)` +
          `${j.pays.length ? ` · 🌍 ${j.pays.join(', ')}` : ''}${j.nonFiltre ? ' · ⚠️ non filtré' : ''}`);
      }
      lignes.push(`➕ **Total des ${v.liens.length} modèles** : 👥 **${v.humains}** humains · ✅ **${v.eligibles}** éligibles · ❌ **${v.nonEligibles}** non éligibles`);
    }
    lignes.push(v.eligibles >= seuil
      ? `💰 Montant à payer : **${montant(v.eligibles)}**`
      : `💰 Montant : **${montant(v.eligibles)}** — ⏳ pas payé : il manque **${seuil - v.eligibles}** clic(s) éligible(s) pour atteindre ${seuil}`);
    if (v.incomplet) lignes.push('⚠️ Un de ses liens n’a pas répondu : total peut-être incomplet (voir plus bas).');
    return lignes.join('\n');
  };
  // (info.nom contient déjà le nom du modèle quand il y en a plusieurs : « Junior — Lina Rose »)
  const blocErreur = ({ info }) => `👤 **${info.nom}**\n🔗 \`${chemin(info.lien)}\`\n⚠️ Erreur de récupération des statistiques.`;

  // Un seul VA : son bloc (tous modèles additionnés), avec « à payer » ou « pas payé »
  if (idVA) return [titre, ...vas.map(bloc), ...erreurs.map(blocErreur)].join('\n\n');

  // Tous les VA : d'abord ceux à payer (au moins SEUIL_PAIEMENT clics éligibles, tous modèles additionnés), puis les autres
  const somme = (liste) => liste.reduce((t, v) => t + v.eligibles, 0);
  const precision = plusieursModeles() ? ', tous modèles additionnés' : '';
  const parties = [
    titre,
    `💰 **À PAYER** _(${seuil} clics éligibles ou plus${precision})_ — **${aPayer.length}** VA`,
    ...(aPayer.length ? aPayer.map(bloc) : ['_Aucun VA n’a atteint le minimum._']),
    '────────────────────',
    `⏳ **PAS PAYÉS** _(moins de ${seuil} clics éligibles${precision})_ — **${pasPayes.length}** VA`,
    pasPayes.length
      ? pasPayes.map((v) => `• **${v.nom}** (${v.liens.length > 1 ? `${v.liens.length} modèles` : `\`${chemin(v.liens[0].info.lien)}\``}) : ` +
          `${v.eligibles} clic(s) éligible(s) · ${v.humains} humain(s) · 💰 **${montant(v.eligibles)}** — il manque **${seuil - v.eligibles}**${v.incomplet ? ' ⚠️' : ''}`).join('\n')
      : '_Aucun._',
    ...(erreurs.length ? ['⚠️ **Statistiques indisponibles** (à vérifier à la main)', ...erreurs.map(blocErreur)] : []),
    totalGlobal(ok).replace(/💰 Total à payer : \*\*[^*]*\*\*/, `💰 Total à payer : **${montant(somme(aPayer))}** _(${aPayer.length} VA à ${seuil} clics éligibles ou plus)_` +
      `\n⏳ Montant non payé (sous le minimum) : **${montant(somme(pasPayes))}** _(${pasPayes.length} VA)_`),
  ];
  return parties.join('\n\n');
}

async function posterBilanClics(periode = 'today') {
  if (!cfg.statsChannelId) return;
  const ch = await client.channels.fetch(cfg.statsChannelId);
  for (const morceau of decouperMessage(await bilanClics(periode, { finDeJournee: true }))) await ch.send({ content: morceau, allowedMentions: { parse: [] } });
  if (cfg.telegramToken) await log(bilanAbonnes(periode === 'yesterday' ? dateEnDecalage(-1) : dateEnDecalage(0)));
}

// Abonnés Telegram amenés par chaque VA, pour #bot-admin seulement (les VA ne les voient pas)
function bilanAbonnes(jour) {
  const lignes = Object.entries(liensVA).map(([cle, info]) => {
    const s = abonnesDuVA(cle, jour);
    return { nom: nomAvecModele(cle, info), s, total: abonnesDuVA(cle, null).nouveaux };
  }).sort((a, b) => b.s.nouveaux - a.s.nouveaux || b.total - a.total)
    .map(({ nom, s, total }) => `• ${nom} : **${s.nouveaux}** nouveau(x)${s.partis ? ` (partis : ${s.partis})` : ''} · ${total} depuis le début`);
  return `📲 **Abonnés Telegram du ${jour}** _(visible par les admins seulement)_\n` + (lignes.join('\n') || '_Aucun VA n’a encore de lien._');
}

// ---------- Parrainage : un VA invite un nouveau VA et touche un bonus sur ses clics ----------
// Chaque VA a SON lien d'invitation Discord (bouton « Mon lien de parrainage »). Quand quelqu'un rejoint
// le serveur, le bot regarde quel lien a servi et note le parrain. Le parrain gagne une prime unique de
// PARRAINAGE_PRIME $ quand son filleul atteint PARRAINAGE_SEUIL clics éligibles (date notée dans « prime »).
// La prime est payée par l'agence : le filleul ne perd rien. Visible par le parrain et les admins seulement.
const FICHIER_PARRAINAGE = path.join(DOSSIER_DONNEES, 'parrainage.json');
const parrainage = chargerJson(FICHIER_PARRAINAGE, { invitations: {}, filleuls: {} });
// invitations : code -> idParrain ; filleuls : idFilleul -> { parrain, nom, nomParrain, date, manuel?, prime? }
const usagesInvitations = new Map(); // code -> nombre d'utilisations (pour savoir quel lien vient de servir)
let invitationsLisibles = null;      // null = pas encore essayé

function sauverParrainage() {
  return sauverJson(FICHIER_PARRAINAGE, parrainage);
}

// Relit les invitations du serveur (il faut la permission « Gérer le serveur »)
async function lireInvitations(guild) {
  try {
    const invitations = await guild.invites.fetch();
    usagesInvitations.clear();
    for (const inv of invitations.values()) usagesInvitations.set(inv.code, inv.uses || 0);
    invitationsLisibles = true;
    return invitations;
  } catch (e) {
    if (invitationsLisibles !== false) { // on prévient une fois (et de nouveau si ça remarchait avant)
      await log(`⚠️ Parrainage : le bot ne peut pas lire les invitations du serveur (${e.message}). Donne-lui la permission **« Gérer le serveur »** (Paramètres du serveur → Rôles → rôle du bot).`);
    }
    invitationsLisibles = false;
    return null;
  }
}

// Lien d'invitation personnel du VA (créé une fois, toujours le même)
async function lienParrainage(member) {
  const guild = member.guild;
  const invitations = await lireInvitations(guild);
  if (!invitations) return null;
  const existant = Object.entries(parrainage.invitations).find(([code, id]) => id === member.id && invitations.has(code));
  if (existant) return `https://discord.gg/${existant[0]}`;
  const salon = guild.systemChannel || guild.rulesChannel
    || guild.channels.cache.find((c) => c.type === ChannelType.GuildText && c.permissionsFor(guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel));
  if (!salon) throw new Error('aucun salon public où créer l’invitation');
  const inv = await salon.createInvite({ maxAge: 0, maxUses: 0, unique: true, reason: `Lien de parrainage de ${member.displayName}` });
  for (const [code, id] of Object.entries(parrainage.invitations)) if (id === member.id) delete parrainage.invitations[code];
  parrainage.invitations[inv.code] = member.id;
  usagesInvitations.set(inv.code, inv.uses || 0);
  await sauverParrainage();
  await log(`🤝 Lien de parrainage créé pour ${member} : <https://discord.gg/${inv.code}>`);
  return `https://discord.gg/${inv.code}`;
}

// Quelqu'un rejoint le serveur : par quel lien de parrainage ?
async function nouveauMembre(member) {
  if (member.user.bot || member.guild.id !== cfg.guildId) return;
  const avant = new Map(usagesInvitations);
  const invitations = await lireInvitations(member.guild);
  if (!invitations) return;
  const utilisee = invitations.find((inv) => (inv.uses || 0) > (avant.get(inv.code) || 0) && parrainage.invitations[inv.code]);
  if (!utilisee) return;
  const idParrain = parrainage.invitations[utilisee.code];
  if (idParrain === member.id) return; // on ne se parraine pas soi-même
  const deja = parrainage.filleuls[member.id];
  if (deja) {
    await log(`🤝 ${member} est revenu(e) sur le serveur par le lien de <@${idParrain}>, mais a déjà un parrain (<@${deja.parrain}>) : rien ne change.`);
    return;
  }
  const parrain = await member.guild.members.fetch(idParrain).catch(() => null);
  parrainage.filleuls[member.id] = {
    parrain: idParrain, nom: member.displayName, nomParrain: parrain?.displayName || '?', date: new Date().toISOString(),
  };
  await sauverParrainage();
  const ageJours = Math.floor((Date.now() - member.user.createdTimestamp) / 86_400_000);
  await log(`🤝 ${member} a rejoint le serveur, **parrainé(e) par ${parrain || `<@${idParrain}>`}**.` +
    (ageJours < 30 ? `\n⚠️ Compte Discord créé il y a seulement **${ageJours} jour(s)** : vérifie que ce n’est pas un 2e compte du parrain.` : '') +
    '\nSi ce n’est pas le bon parrain : `/parrain`.');
}

// Clics éligibles d'un membre (tous ses marchés) sur une période Short.io
async function eligiblesDuMembre(id, periode) {
  let n = 0;
  for (const [cle, info] of Object.entries(liensVA)) {
    if (cle.startsWith(`${id}:`)) n += (await chiffresDuLien(info.lien, periode)).eligibles;
  }
  return n;
}

function dollars(x) {
  return `$${x.toFixed(2)}`;
}

// Le filleul a-t-il atteint le seuil ? Si oui (et pas encore noté), la prime est gagnée ce jour-là (aaaa-mm-jj).
// Renvoie le nombre de clics éligibles du filleul depuis le début.
async function verifierPrime(idFilleul, jour, dejaConnu = null) {
  const f = parrainage.filleuls[idFilleul];
  if (!f || f.prime) return null;
  const depuisLeDebut = dejaConnu ?? await eligiblesDuMembre(idFilleul, 'total');
  if (depuisLeDebut >= cfg.parrainageSeuil && !f.prime) {
    f.prime = jour;
    await sauverParrainage();
    await log(`🎉 <@${idFilleul}> a atteint **${cfg.parrainageSeuil} clics éligibles** : son parrain <@${f.parrain}> gagne la prime de parrainage de **${dollars(cfg.parrainagePrime)}**.`);
  }
  return depuisLeDebut;
}

// Chaque nuit : vérifie tous les filleuls qui n'ont pas encore rapporté leur prime (jour = hier)
async function verifierPrimes(jour) {
  for (const id of Object.keys(parrainage.filleuls)) {
    try { await verifierPrime(id, jour); } catch (e) { console.error('Parrainage :', e.message); }
  }
}

function jourLisible(aaaammjj) {
  return aaaammjj.split('-').reverse().join('/');
}

// Primes d'un parrain : p = periodeClics(...) ; seules les primes gagnées pendant la période comptent dans le total
async function bonusParrainage(idParrain, p) {
  const filleuls = Object.entries(parrainage.filleuls).filter(([, f]) => f.parrain === idParrain);
  const lignes = [];
  let total = 0;
  for (const [idFilleul, f] of filleuls) {
    try {
      const depuisLeDebut = await verifierPrime(idFilleul, ymd(Date.now()));
      if (f.prime) {
        const dansLaPeriode = f.prime >= p.debut && f.prime <= p.fin;
        if (dansLaPeriode) total += cfg.parrainagePrime;
        lignes.push(`• ${f.nom} : ✅ prime de **${dollars(cfg.parrainagePrime)}** gagnée le ${jourLisible(f.prime)}${dansLaPeriode ? '' : ' _(autre période)_'}` +
          (f.reclamee ? ` · 💰 réclamée le ${dateFr(f.reclamee)}` : ' · pas encore réclamée'));
      } else {
        lignes.push(`• ${f.nom} : ⏳ ${depuisLeDebut}/${cfg.parrainageSeuil} clics éligibles (prime à ${cfg.parrainageSeuil})`);
      }
    } catch (e) {
      lignes.push(`• ${f.nom} : ❓ statistiques indisponibles (${e.message})`);
    }
  }
  return { nb: filleuls.length, lignes, total };
}

// Récapitulatif pour les admins (/parrainages)
async function bilanParrainage(choix) {
  const p = periodeClics(choix);
  const parrains = [...new Set(Object.values(parrainage.filleuls).map((f) => f.parrain))];
  if (!parrains.length) return '🤝 **Parrainage** — aucun filleul pour le moment.';
  const blocs = [];
  let total = 0;
  for (const id of parrains) {
    const b = await bonusParrainage(id, p);
    total += b.total;
    const nom = Object.values(parrainage.filleuls).find((f) => f.parrain === id)?.nomParrain || '?';
    blocs.push(`👤 **${nom}** (<@${id}>) — ${b.nb} filleul(s) · à payer sur cette période : **${dollars(b.total)}**\n${b.lignes.join('\n')}`);
  }
  return [`🤝 **PARRAINAGE — ${p.titre}**`, ...blocs,
    `💵 **Total des primes à payer : ${dollars(total)}**\n_Prime unique de ${dollars(cfg.parrainagePrime)} par filleul, quand il atteint ${cfg.parrainageSeuil} clics éligibles depuis son arrivée._`].join('\n\n');
}

function primeLisible() {
  const p = cfg.parrainagePrime;
  return `${Number.isInteger(p) ? p : p.toFixed(2)} $`;
}

function avertissementCompteRecent(member) {
  const ageJours = Math.floor((Date.now() - member.user.createdTimestamp) / 86_400_000);
  return ageJours < 30 ? `\n⚠️ Compte Discord créé il y a seulement **${ageJours} jour(s)** : vérifie que ce n’est pas un 2e compte du parrain.` : '';
}

// « Choisir mon parrain » : un VA arrivé sans lien choisit lui-même son parrain (une seule fois, définitif)
async function choisirParrain(member, cible) {
  const deja = parrainage.filleuls[member.id];
  if (deja) return `ℹ️ Tu as déjà un parrain : <@${deja.parrain}>. Ce choix ne peut pas être changé (en cas d’erreur, demande à un admin).`;
  if (!cible) return '😕 Cette personne n’est pas sur le serveur.';
  if (cible.id === member.id) return '⛔ Tu ne peux pas être ton propre parrain.';
  if (cible.user.bot || !estVA(cible)) return '⛔ Ton parrain doit être un VA de l’agence.';
  if (parrainage.filleuls[cible.id]?.parrain === member.id) return '⛔ Impossible : cette personne est déjà ton filleul.';
  parrainage.filleuls[member.id] = {
    parrain: cible.id, nom: member.displayName, nomParrain: cible.displayName, date: new Date().toISOString(), choisi: true,
  };
  await sauverParrainage();
  await log(`🤝 ${member} a choisi ${cible} comme parrain (bouton « Choisir mon parrain », sans lien de parrainage).` +
    avertissementCompteRecent(member) + '\nSi c’est une erreur : `/parrain`.');
  return `✅ ${cible} est maintenant ton parrain. Ce choix est définitif.`;
}

function barreProgression(n, max) {
  const plein = Math.min(10, Math.floor((n / max) * 10));
  return '▰'.repeat(plein) + '▱'.repeat(10 - plein);
}

// « Mes filleuls » : liens et clics de chaque filleul du VA (réponse visible par lui seul)
async function mesFilleuls(member) {
  const filleuls = Object.entries(parrainage.filleuls).filter(([, f]) => f.parrain === member.id);
  if (!filleuls.length) {
    return { content: '👥 Tu n’as pas encore de filleul. Clique sur **« Mon lien de parrainage »** et partage ton lien !', embeds: [] };
  }
  const blocs = [];
  for (const [id, f] of filleuls) {
    const lignes = [`👤 **${f.nom}** — arrivé(e) le ${dateFr(f.date)}`];
    const cles = Object.keys(liensVA).filter((k) => k.startsWith(`${id}:`));
    if (!cles.length) lignes.push('🔗 Pas encore de lien tracking');
    let total = 0;
    let complet = true;
    for (const cle of cles) {
      const info = liensVA[cle];
      try {
        const j = await chiffresDuLien(info.lien, 'today');
        const t = Math.max((await chiffresDuLien(info.lien, 'total')).eligibles, j.eligibles); // le total peut avoir du retard
        total += t;
        lignes.push(`🔗 ${info.lien} — aujourd’hui : **${j.eligibles}** · depuis le début : **${t}** clics éligibles`);
      } catch (e) {
        complet = false;
        lignes.push(`🔗 ${info.lien} — ❓ statistiques indisponibles`);
      }
    }
    if (complet && cles.length) await verifierPrime(id, ymd(Date.now()), total);
    if (f.reclamee) lignes.push(`💰 Bonus de ${primeLisible()} réclamé le ${dateFr(f.reclamee)}`);
    else if (f.prime) lignes.push(`✅ **${cfg.parrainageSeuil} clics atteints !** Clique sur **« Réclamer mon bonus »** pour tes ${primeLisible()}.`);
    else lignes.push(`⏳ ${barreProgression(total, cfg.parrainageSeuil)} ${total}/${cfg.parrainageSeuil} clics éligibles`);
    blocs.push(lignes.join('\n'));
  }
  let texte = blocs.join('\n\n');
  if (texte.length > 4000) texte = texte.slice(0, 3990) + '\n…';
  return {
    content: null,
    embeds: [new EmbedBuilder().setColor(0x5865f2).setTitle(`👥 Mes filleuls (${filleuls.length})`).setDescription(texte)
      .setFooter({ text: `${primeLisible()} par filleul qui atteint ${cfg.parrainageSeuil} clics éligibles · clics humains des pays éligibles seulement` })],
  };
}

// « Réclamer mon bonus » : les primes gagnées et pas encore réclamées sont signalées aux admins
async function reclamerBonus(member) {
  const filleuls = Object.entries(parrainage.filleuls).filter(([, f]) => f.parrain === member.id);
  if (!filleuls.length) return '👥 Tu n’as pas encore de filleul : pas de bonus à réclamer pour l’instant.';
  const reclames = [];
  const enAttente = [];
  for (const [id, f] of filleuls) {
    let total = null;
    if (!f.prime) {
      try { total = await verifierPrime(id, ymd(Date.now())); } catch (e) { console.error('Parrainage :', e.message); }
    }
    if (f.reclamee) continue;
    if (f.prime) {
      f.reclamee = new Date().toISOString();
      reclames.push(`• ${f.nom} (<@${id}>) — ${cfg.parrainageSeuil} clics atteints le ${jourLisible(f.prime)}`);
    } else {
      enAttente.push(`• ${f.nom} : ${total ?? '?'}/${cfg.parrainageSeuil} clics éligibles`);
    }
  }
  if (!reclames.length) {
    return '😕 Aucun bonus à réclamer pour le moment.' +
      (enAttente.length ? `\nTes filleuls doivent atteindre **${cfg.parrainageSeuil} clics éligibles** :\n${enAttente.join('\n')}` : '\nTous tes bonus ont déjà été réclamés.');
  }
  await sauverParrainage();
  const somme = reclames.length * cfg.parrainagePrime;
  await log(`💰 <@&${cfg.adminRoleId}> ${member} réclame **${dollars(somme)}** de bonus de parrainage :\n${reclames.join('\n')}`);
  return `✅ Bonus réclamé : **${dollars(somme)}** (${reclames.length} filleul(s)). Les admins sont prévenus et te paieront avec ta prochaine paie.`;
}

// ---------- Nettoyage des vidéos (métadonnées + petites variations invisibles) ----------
const TAILLE_MAX = 9.5 * 1024 * 1024; // Discord refuse les fichiers de plus de 10 Mo envoyés par un bot
const DUREE_MAX_NETTOYAGE = 4 * 60 * 1000; // au-delà, on envoie l'originale (Discord n'attend que 15 min)

function hasard(min, max) {
  return min + Math.random() * (max - min);
}

function lancerFfmpeg(args, timeout = 180_000) {
  return new Promise((resolve, reject) => {
    execFile(ffmpegPath, args, { timeout, maxBuffer: 10 * 1024 * 1024 }, (err, _sortie, erreurs) => {
      if (err) reject(Object.assign(new Error((erreurs || '').trim() || err.message), { tropLong: err.killed }));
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
  const depart = Date.now();
  // Variations tirées au hasard : chaque copie distribuée est unique
  const rognage = 2 * Math.floor(hasard(2, 9));            // 4 à 16 pixels, nombre pair
  const x = 2 * Math.floor(Math.random() * (rognage / 2 + 1)); // position du rognage
  const y = 2 * Math.floor(Math.random() * (rognage / 2 + 1));
  const luminosite = hasard(-0.02, 0.02).toFixed(3);
  const saturation = hasard(0.97, 1.03).toFixed(3);

  // Débit calculé d'après la durée : la vidéo tient sous la limite de Discord dès le premier essai,
  // au lieu de ré-encoder plusieurs fois (trop lent sur le serveur).
  const duree = await dureeVideo(entree);
  const kbpsMax = duree > 0 ? Math.floor((TAILLE_MAX * 0.9 * 8) / 1000 / duree) - 96 : 2500;
  const essais = [
    { largeurMax: 720, kbps: Math.min(kbpsMax, 3500), preset: 'veryfast' },
    { largeurMax: 540, kbps: Math.floor(Math.min(kbpsMax, 3500) * 0.75), preset: 'ultrafast' },
  ].filter((e) => e.kbps >= 150);
  if (!essais.length) return { fichier: null, raison: `vidéo trop longue (${Math.round(duree)} s) pour tenir sous 10 Mo` };

  let derniereErreur = null;
  for (const [i, essai] of essais.entries()) {
    const reste = DUREE_MAX_NETTOYAGE - (Date.now() - depart);
    if (reste < 20_000) { derniereErreur = derniereErreur || 'nettoyage trop long'; break; }
    const sortie = path.join(dossier, `nettoyee-${i}.mp4`);
    try {
      await lancerFfmpeg([
        '-hide_banner', '-loglevel', 'error', '-y', '-i', entree,
        '-map', '0:v:0', '-map', '0:a:0?',
        '-map_metadata', '-1', '-map_chapters', '-1',
        '-vf', `crop=iw-${rognage}:ih-${rognage}:${x}:${y},scale='min(${essai.largeurMax},trunc(iw/2)*2)':-2,eq=brightness=${luminosite}:saturation=${saturation},setsar=1`,
        '-c:v', 'libx264', '-preset', essai.preset, '-crf', '23',
        '-maxrate', `${essai.kbps}k`, '-bufsize', `${essai.kbps}k`, '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '96k',
        '-fflags', '+bitexact', '-flags:v', '+bitexact', '-flags:a', '+bitexact',
        '-metadata', 'title=', '-metadata', 'comment=', '-metadata', 'encoder=',
        '-movflags', '+faststart',
        sortie,
      ], reste);
    } catch (e) {
      derniereErreur = e.tropLong ? 'nettoyage trop long' : e.message.split('\n').slice(-1)[0].slice(0, 200);
      console.error(`Nettoyage (essai ${i + 1}/${essais.length}) :`, e.message);
      await fs.promises.rm(sortie, { force: true });
      continue;
    }
    const { size } = await fs.promises.stat(sortie);
    console.log(`🧼 Vidéo nettoyée en ${Math.round((Date.now() - depart) / 1000)} s (${(size / 1024 / 1024).toFixed(1)} Mo)`);
    if (size <= TAILLE_MAX) return { fichier: sortie };
    derniereErreur = `trop lourde même compressée (${(size / 1024 / 1024).toFixed(1)} Mo)`;
    await fs.promises.rm(sortie, { force: true });
  }
  return { fichier: null, raison: derniereErreur || 'raison inconnue' };
}

// Durée de la vidéo en secondes (0 si inconnue)
function dureeVideo(fichier) {
  return new Promise((resolve) => {
    execFile(ffmpegPath, ['-hide_banner', '-i', fichier], (_err, _sortie, infos = '') => {
      const m = infos.match(/Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/);
      resolve(m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0);
    });
  });
}

function dateDuJour() {
  return new Date().toLocaleDateString('fr-FR', { timeZone: cfg.fuseau });
}

// ---------- Liste des membres ----------
// Discord limite fortement le téléchargement complet des membres (opcode 8 « rate limited »).
// Grâce à l'intent GuildMembers, le cache reste à jour tout seul : on ne recharge qu'au plus toutes les 10 min,
// et si Discord refuse, on se contente du cache au lieu de planter.
const dernierChargementMembres = new Map();
async function chargerMembres(guild) {
  const dernier = dernierChargementMembres.get(guild.id) || 0;
  if (Date.now() - dernier < 10 * 60 * 1000) return;
  try {
    await guild.members.fetch();
    dernierChargementMembres.set(guild.id, Date.now());
  } catch (e) {
    console.warn(`⚠️ Liste des membres non rechargée (${e.message}) : utilisation du cache.`);
  }
}

// ---------- Bilan quotidien ----------
async function envoyerBilan(remiseAZero) {
  const guild = await client.guilds.fetch(cfg.guildId);
  await chargerMembres(guild);
  const roleVA = await guild.roles.fetch(cfg.vaRoleId);
  const lignes = [];
  const sansVideo = [];
  for (const membre of roleVA.members.values()) {
    const n = statsDuJour.get(membre.id) || 0;
    if (n > 0) lignes.push(`• ${membre.displayName} : **${n}** vidéo(s)`);
    else sansVideo.push(membre.displayName);
  }
  const stock = await texteStock();
  const texte =
    `📊 **Bilan du ${dateDuJour()}**\n` +
    (lignes.length ? lignes.join('\n') : '_Aucune vidéo prise aujourd’hui._') +
    (sansVideo.length ? `\n\n😴 **Rien pris aujourd’hui :** ${sansVideo.join(', ')}` : '') +
    `\n\n📦 Vidéos dans le stock : ${stock} (elles restent disponibles après l’envoi)` +
    (cfg.heuresPosts.length ? `\n\n${await bilanPosts(dateEnDecalage(0), true)}` : '');
  if (remiseAZero) { statsDuJour.clear(); alertesStock.clear(); }
  return texte;
}

// ---------- Rappels de posts dans le salon privé de chaque VA (catégorie Accueil) ----------
// À chaque heure de HEURES_POSTS, le bot mentionne le VA dans son salon pour qu'il poste un réel,
// puis DELAI_DEMANDE_LIEN minutes plus tard, il lui demande le lien du post.
// Seuls les salons dont le membre a le rôle VA sont concernés (pas les arrivants pas encore acceptés).
const TEXTES_RAPPEL = [
  (va, h) => `${va} il est ${h} ⏰ c’est l’heure de poster un réel sur ton compte ${cfg.reseauPosts} !`,
  (va, h) => `${va} petit rappel de ${h} 🎬 : publie ton réel sur ${cfg.reseauPosts} maintenant. On compte sur toi 💪`,
  (va, h) => `${va} c’est l’heure ⏰ (${h}) : un réel à poster sur ton compte ${cfg.reseauPosts}, c’est parti !`,
];
const TEXTES_DEMANDE_LIEN = [
  (va, h) => `Hello ${va} ! 🔗 Peux-tu déposer ici le lien du réel que tu as publié à ${h} ?`,
  (va, h) => `${va} as-tu posté ton réel de ${h} ? Envoie ici le lien du post, merci 🙏`,
];

// « 16:00 » -> « 16h », « 16:30 » -> « 16h30 »
function heureLisible(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h}h${m ? String(m).padStart(2, '0') : ''}`;
}

// Heure + minutes, en restant dans la journée : (« 23:30 », 60) -> [0, 30]
function heurePlus(hhmm, minutes) {
  const [h, m] = hhmm.split(':').map(Number);
  const total = (((h * 60 + m + minutes) % 1440) + 1440) % 1440;
  return [Math.floor(total / 60), total % 60];
}

// Salons d'accueil (sujet « accueil:<id> ») dont le membre est encore là et a le rôle VA
async function salonsDesVA() {
  const guild = await client.guilds.fetch(cfg.guildId);
  const [salons] = await Promise.all([guild.channels.fetch(), chargerMembres(guild)]);
  const resultat = [];
  for (const salon of salons.values()) {
    const id = salon?.topic?.startsWith('accueil:') && salon.topic.slice('accueil:'.length);
    const membre = id && guild.members.cache.get(id);
    if (membre?.roles.cache.has(cfg.vaRoleId)) resultat.push({ salon, membre });
  }
  return resultat;
}

async function envoyerAuxVA(textes, heure) {
  const cibles = await salonsDesVA();
  for (const { salon, membre } of cibles) {
    const texte = textes[Math.floor(Math.random() * textes.length)](`${membre}`, heureLisible(heure));
    try {
      await salon.send({ content: texte, allowedMentions: { users: [membre.id] } });
    } catch (e) {
      console.error(`Rappel de post (#${salon.name}) :`, e.message);
    }
  }
  return cibles.length;
}

// Morceaux de phrase fixes qui permettent de reconnaître un rappel du bot (garder en phase avec les textes ci-dessus)
const SIGNATURES_RAPPEL = [
  'c’est l’heure de poster un réel', 'petit rappel de', ': un réel à poster sur ton compte',
  'Peux-tu déposer ici le lien du réel', 'as-tu posté ton réel de',
];
const DUREE_VIE_RAPPEL = 24 * 60 * 60 * 1000;

// Vidéos données en message normal dans les salons de posting : supprimées au bout de 1 h (liste gardée
// dans un fichier, pour que rien ne soit oublié si le bot redémarre)
const DUREE_VIE_VIDEO = 60 * 60 * 1000; // 1 h (anciennes vidéos postées en message normal)
const DUREE_VIE_MESSAGE_VIDEO = 10 * 60 * 1000; // message « visible par toi seul » avec la vidéo : 10 min
const FICHIER_VIDEOS_A_EFFACER = path.join(DOSSIER_DONNEES, 'videos-a-effacer.json');
const videosAEffacer = chargerJson(FICHIER_VIDEOS_A_EFFACER, []);
async function effacerAnciennesVideos() {
  const restantes = [];
  let supprimees = 0;
  for (const v of videosAEffacer) {
    if (Date.now() - v.date < DUREE_VIE_VIDEO) { restantes.push(v); continue; }
    try {
      const salon = await client.channels.fetch(v.salon);
      await salon.messages.delete(v.message);
      supprimees++;
    } catch (e) {
      // Déjà supprimée (10008) ou salon disparu (10003) : on l'oublie ; sinon on réessaiera dans une heure
      if (![10003, 10008].includes(e.code)) { restantes.push(v); console.error('Suppression vidéo :', e.message); }
    }
  }
  if (restantes.length !== videosAEffacer.length) {
    videosAEffacer.splice(0, videosAEffacer.length, ...restantes);
    await sauverJson(FICHIER_VIDEOS_A_EFFACER, videosAEffacer);
  }
  if (supprimees) console.log(`🧹 ${supprimees} vidéo(s) de plus de 1 h supprimée(s)`);
}

// Supprime les rappels du bot de plus de 24 h dans les salons des VA (fait toutes les heures,
// donc rien n'est perdu si le bot redémarre entre-temps)
async function nettoyerAnciensRappels() {
  let supprimes = 0;
  for (const { salon } of await salonsDesVA()) {
    const messages = await salon.messages.fetch({ limit: 100 }).catch(() => null);
    if (!messages) continue;
    for (const msg of messages.values()) {
      if (msg.author.id !== client.user.id) continue;
      if (Date.now() - msg.createdTimestamp < DUREE_VIE_RAPPEL) continue;
      if (!SIGNATURES_RAPPEL.some((s) => msg.content.includes(s))) continue;
      await msg.delete().then(() => supprimes++).catch((e) => console.error(`Suppression rappel (#${salon.name}) :`, e.message));
    }
  }
  if (supprimes) console.log(`🧹 ${supprimes} ancien(s) rappel(s) supprimé(s) dans les salons des VA`);
}

function programmerRappelsDePosts() {
  cron.schedule('5 * * * *', () => {
    nettoyerAnciensRappels().catch((e) => console.error('Nettoyage des rappels :', e.message));
  }, { timezone: cfg.fuseau });
  // Vidéos données : vérifié toutes les 5 minutes, pour qu'elles disparaissent environ 1 h après l'envoi
  cron.schedule('*/5 * * * *', () => {
    effacerAnciennesVideos().catch((e) => console.error('Nettoyage des vidéos :', e.message));
  }, { timezone: cfg.fuseau });
  for (const heure of cfg.heuresPosts) {
    const [h, m] = heure.split(':').map(Number);
    cron.schedule(`${m} ${h} * * *`, () => {
      envoyerAuxVA(TEXTES_RAPPEL, heure).catch((e) => console.error('Rappel de post :', e.message));
    }, { timezone: cfg.fuseau });
    if (cfg.delaiDemandeLien > 0) {
      const [h2, m2] = heurePlus(heure, cfg.delaiDemandeLien);
      cron.schedule(`${m2} ${h2} * * *`, () => {
        envoyerAuxVA(TEXTES_DEMANDE_LIEN, heure).catch((e) => console.error('Demande de lien :', e.message));
      }, { timezone: cfg.fuseau });
    }
  }
  if (cfg.heuresPosts.length) {
    console.log(`🎬 Rappels de posts dans les salons des VA à ${cfg.heuresPosts.map(heureLisible).join(', ')}` +
      (cfg.delaiDemandeLien > 0 ? `, demande du lien ${cfg.delaiDemandeLien} min après` : ''));
  }
}

// ---------- Liens de posts envoyés par les VA dans leur salon (✅ + bilan) ----------
// Un lien envoyé par un VA dans SON salon d'accueil = un post. Le bot met ✅ et le note par jour.
const FICHIER_POSTS = path.join(DOSSIER_DONNEES, 'posts.json');
const postsParJour = chargerJson(FICHIER_POSTS, {}); // "jj/mm/aaaa" -> { idDiscord: [liens] }
let ecriturePosts = Promise.resolve();

function sauverPosts() {
  const jours = Object.keys(postsParJour); // on garde les 60 derniers jours
  const enDate = (j) => { const [d, m, a] = j.split('/'); return `${a}${m}${d}`; };
  for (const j of jours.sort((x, y) => enDate(x).localeCompare(enDate(y))).slice(0, Math.max(jours.length - 60, 0))) delete postsParJour[j];
  ecriturePosts = ecriturePosts.then(() => sauverJson(FICHIER_POSTS, postsParJour)).catch((e) => console.error('Sauvegarde des posts :', e.message));
  return ecriturePosts;
}

client.on('messageCreate', async (message) => {
  try {
    if (message.author.bot || !message.guild || message.channel.topic !== `accueil:${message.author.id}`) return;
    const liens = [...message.content.matchAll(/https?:\/\/[^\s<>]+/gi)].map((m) => m[0]);
    if (!liens.length) return;
    const duJour = (postsParJour[dateEnDecalage(0)] ||= {});
    duJour[message.author.id] = [...new Set([...(duJour[message.author.id] || []), ...liens])];
    await sauverPosts();
    await message.react('✅');
  } catch (e) {
    console.error('Lien de post :', e.message);
  }
});

// Combien de liens chaque VA a envoyés un jour donné, et qui n'a rien envoyé
async function bilanPosts(jour, enCours = false) {
  const attendus = cfg.heuresPosts.length;
  const duJour = postsParJour[jour] || {};
  const vas = (await salonsDesVA()).map(({ membre }) => ({ nom: membre.displayName, n: (duJour[membre.id] || []).length }));
  const titre = `📋 **Liens de posts du ${jour}**${enCours ? ' _(journée en cours)_' : ''}`;
  if (!vas.length) return `${titre}\n_Aucun VA n’a de salon d’accueil._`;
  const lignes = vas.filter((v) => v.n).sort((a, b) => b.n - a.n)
    .map((v) => `• ${v.nom} : **${v.n}**${attendus ? `/${attendus}` : ''} lien(s) ${attendus && v.n < attendus ? '⚠️' : '✅'}`);
  const rien = vas.filter((v) => !v.n).map((v) => v.nom);
  return titre + '\n' + (lignes.length ? lignes.join('\n') : '_Aucun lien reçu._') +
    (rien.length ? `\n❌ **Aucun lien envoyé :** ${rien.join(', ')}` : '');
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
      .addIntegerOption((o) => o.setName('modele').setDescription('Quel modèle (par défaut : modèle 1)')
        .addChoices(...cfg.modeles.map((m) => ({ name: `${m.num} — ${m.nom || `Modèle ${m.num}`}`.slice(0, 100), value: m.num }))))
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('installer-tracking')
      .setDescription('Poste le bouton « Reçois mon lien tracking » (dans ce salon)')
      .addStringOption((o) => o.setName('marche').setDescription('Ex : FR, US, ES').setRequired(true))
      .addIntegerOption((o) => o.setName('modele').setDescription('Quel modèle (par défaut : modèle 1)')
        .addChoices(...cfg.modeles.map((m) => ({ name: `${m.num} — ${m.nom || `Modèle ${m.num}`}`.slice(0, 100), value: m.num }))))
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('installer-clics')
      .setDescription('Poste le message « Consulter mes clics » avec ses boutons (dans ce salon)')
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('installer-parrainage')
      .setDescription('Poste le bouton « Mon lien de parrainage » (dans ce salon)')
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('parrain')
      .setDescription('Définir (ou retirer) le parrain d’un VA')
      .addUserOption((o) => o.setName('filleul').setDescription('Le VA parrainé').setRequired(true))
      .addUserOption((o) => o.setName('parrain').setDescription('Son parrain (laisse vide pour retirer le parrain)'))
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('parrainages')
      .setDescription('Voir les parrains, leurs filleuls et les bonus')
      .addStringOption((o) => o.setName('periode').setDescription('Par défaut : cycle actuel')
        .addChoices({ name: 'Cycle actuel (lundi → aujourd’hui)', value: 'cycle' }, { name: 'Dernier cycle payé', value: 'dernier' }))
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('stock')
      .setDescription('Combien de vidéos restent à distribuer')
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('bilan')
      .setDescription('Voir le bilan des VA aujourd’hui')
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('test-shortio')
      .setDescription('Teste l’API Short.io et montre la réponse brute de chaque appel')
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('reparer-liens')
      .setDescription('Vérifie le lien Short.io de chaque VA et recrée ceux qui n’existent plus sur le domaine')
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('stats')
      .setDescription('Voir les clics, montants et abonnés de chaque VA')
      .addStringOption((o) => o.setName('jour').setDescription('Par défaut : aujourd’hui')
        .addChoices({ name: 'Aujourd’hui (en cours)', value: 'today' }, { name: 'Hier (journée complète)', value: 'yesterday' }))
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('stats-va')
      .setDescription('Total des clics et du montant par VA : cette semaine, semaine passée, mois…')
      .addStringOption((o) => o.setName('periode').setDescription('Par défaut : cette semaine').addChoices(...CHOIX_PERIODE_ADMIN))
      .addStringOption((o) => o.setName('va').setDescription('Un seul VA (sinon : tous les VA)').setAutocomplete(true))
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('owner')
      .setDescription('Écrire dans ce salon au nom de « Owner », sans ton nom ni ta photo')
      .addStringOption((o) => o.setName('message').setDescription('Ton message (écris \\n pour aller à la ligne)').setMaxLength(2000))
      .addAttachmentOption((o) => o.setName('fichier').setDescription('Image, vidéo ou fichier à joindre (facultatif)'))
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('radar')
      .setDescription('Radar des faux clics : vrais / faux clics de chaque VA')
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('sauvegarde')
      .setDescription('Télécharger toutes les données du bot (vidéos envoyées, liens des VA, parrainage…)')
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('restaurer')
      .setDescription('Remplacer les données du bot par une sauvegarde (le bot redémarre ensuite)')
      .addAttachmentOption((o) => o.setName('fichier').setDescription('Le fichier .json obtenu avec /sauvegarde').setRequired(true))
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  ].map((c) => c.toJSON());
  await guild.commands.set(commandes);
  console.log('✅ Commandes installées');
  console.log(`💾 Données gardées dans : ${DOSSIER_DONNEES}`);
  if (SANS_VOLUME_SUR_RAILWAY) {
    await log('⚠️ **Le bot tourne sur Railway sans Volume** : ses données (vidéos déjà envoyées, liens des VA, parrainage…) ' +
      'seront **effacées au prochain redéploiement**. Ajoute un Volume au service (voir le README, section « Railway »).');
  }
  if (doublonsRetires.length) {
    await log('🔗 **Un seul lien tracking par VA désormais.** Les liens en double ont été retirés du bot (le plus ancien est gardé) :\n' +
      doublonsRetires.map((d) => `• ${d.nom} : ~~${d.lien}~~ → garde **${d.remplacePar}**`).join('\n') +
      '\n➡️ Tu peux supprimer les liens barrés dans Short.io. Vérifie que ces VA ont bien le lien gardé dans leur bio.');
  }
  if (await lireInvitations(guild)) console.log(`🤝 Parrainage prêt (${usagesInvitations.size} invitation(s) suivie(s))`);
  else console.log('⚠️ Parrainage : donne au bot la permission « Gérer le serveur » pour reconnaître les parrains');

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

  // Bilan des clics (et abonnés) de la journée dans #daily-stat, à 23h30 par défaut (HEURE_DAILY_STAT)
  if (cfg.statsChannelId) {
    const [hS, mS] = cfg.heureDailyStat.split(':');
    cron.schedule(`${parseInt(mS, 10)} ${parseInt(hS, 10)} * * *`, async () => {
      try { await posterBilanClics('today'); } catch (e) { console.error('Bilan des clics :', e.message); }
    }, { timezone: cfg.fuseau });
    console.log(`📈 Daily stat (journée en cours) à ${cfg.heureDailyStat} dans le salon STATS_CHANNEL_ID — ${cfg.prixParClic} $ par clic éligible, pays : ${cfg.paysEligibles.join(', ')}`);
  } else {
    console.log('ℹ️ STATS_CHANNEL_ID vide : pas de bilan automatique des clics (la commande /stats marche quand même)');
  }

  // Chaque lundi : stat de la semaine passée (lundi → dimanche) de chaque VA dans #bot-admin
  if (cfg.shortioKey) {
    const [hW, mW] = cfg.heureStatSemaine.split(':');
    cron.schedule(`${parseInt(mW, 10)} ${parseInt(hW, 10)} * * 1`, async () => {
      try {
        for (const morceau of decouperMessage(await statPeriode('dernier'))) await log(morceau);
      } catch (e) { console.error('Stat de la semaine :', e.message); await log(`⚠️ Stat de la semaine impossible : ${e.message}`); }
    }, { timezone: cfg.fuseau });
    console.log(`📅 Stat de la semaine passée le lundi à ${cfg.heureStatSemaine} dans #bot-admin`);
  }

  // Parrainage : chaque nuit, note les filleuls qui ont atteint le seuil la veille (prime gagnée hier)
  const [hPr, mPr] = cfg.heureStats.split(':');
  cron.schedule(`${parseInt(mPr, 10)} ${parseInt(hPr, 10)} * * *`, async () => {
    try { await verifierPrimes(jourDecale(-1).ymd); } catch (e) { console.error('Parrainage :', e.message); }
  }, { timezone: cfg.fuseau });

  // Radar des faux clics : rapport de la semaine le dimanche soir dans #bot-admin
  if (cfg.shortioKey) {
    const [hR2, mR2] = cfg.radarHeure.split(':');
    cron.schedule(`${parseInt(mR2, 10)} ${parseInt(hR2, 10)} * * 0`, async () => {
      try { await rapportRadarHebdo(); } catch (e) { console.error('Rapport du radar :', e.message); await log(`⚠️ Rapport du radar impossible : ${e.message}`); }
    }, { timezone: cfg.fuseau });
    console.log(`📡 Radar des faux clics : rapport le dimanche à ${cfg.radarHeure}${cfg.radarAvertirVA ? ', avertissement privé aux suspects ACTIVÉ' : ''}`);
  }

  console.log(`⏰ Rappel à ${cfg.heureRappel}, bilan à ${cfg.heureBilan} (${cfg.fuseau})`);
  // Modèles chargés (pour voir tout de suite si MODELE2_… est bien pris en compte)
  if (plusieursModeles()) {
    const liste = cfg.modeles.map((m) => `• **${m.num}** — ${m.nom || `Modèle ${m.num}`} : stock <#${m.stockChannelId}>` +
      ` · liens \`${m.shortioDomain || '?'}\` · Telegram ${canalTelegram(m.num) ? `\`${canalTelegram(m.num)}\`` : '❌ aucun canal'}`).join('\n');
    console.log(`👯 ${cfg.modeles.length} modèles : ${cfg.modeles.map((m) => `${m.num} = ${m.nom}`).join(', ')}`);
    log(`👯 **Modèles chargés au démarrage**\n${liste}\n_Dans un salon dont le nom contient « modele2 » (ou dans la catégorie « … 2 »), /installer-posting et /installer-tracking choisissent le modèle 2 tout seuls._`);
  }
  demarrerTelegram().catch((e) => console.error('Telegram :', e.message)); // tourne en continu, en parallèle
  programmerRappelsDePosts();
  diagnosticShortio().then((t) => t && log(t)).catch((e) => console.error('Diagnostic Short.io :', e.message));

  // Bilan complet des liens de posts de la veille dans #bot-admin (après la dernière demande de lien)
  if (cfg.heuresPosts.length) {
    const [hP, mP] = cfg.heureStats.split(':');
    cron.schedule(`${parseInt(mP, 10)} ${parseInt(hP, 10)} * * *`, async () => {
      try { await log(await bilanPosts(dateEnDecalage(-1))); } catch (e) { console.error('Bilan des posts :', e.message); }
    }, { timezone: cfg.fuseau });
  }
  console.log(ffmpegPath && fs.existsSync(ffmpegPath)
    ? '🧼 ffmpeg prêt : les vidéos seront nettoyées'
    : '⚠️ ffmpeg introuvable : les vidéos seront envoyées sans nettoyage');

  if (cfg.driveDossierId) {
    try {
      const restantes = (await listerDossier(cfg.driveDossierId)).filter((f) => !misDeCote(f.id));
      console.log(`📁 Google Drive : ${restantes.length} vidéo(s) du dossier GDRIVE_DOSSIER à distribuer`);
    } catch (e) {
      console.error(`⚠️ Google Drive inaccessible : ${e.message}`);
    }
  }
});

// ---------- Parrainage : arrivées sur le serveur ----------
// ---------- /owner : un admin écrit au nom de « Owner » (ni son nom ni sa photo) ----------
// Le bot envoie le message par un « webhook » du salon, avec le nom OWNER_NOM et la photo OWNER_AVATAR
// (ou le logo du serveur). Il faut au bot la permission « Gérer les webhooks ».
const webhooksOwner = new Map(); // id du salon -> webhook du bot
async function webhookOwner(salon) {
  if (webhooksOwner.has(salon.id)) return webhooksOwner.get(salon.id);
  const existants = await salon.fetchWebhooks();
  const wh = existants.find((w) => w.owner?.id === client.user.id && w.name === 'Owner (bot)')
    || await salon.createWebhook({ name: 'Owner (bot)', reason: 'Commande /owner' });
  webhooksOwner.set(salon.id, wh);
  return wh;
}
async function envoyerCommeOwner(salon, texte, fichier) {
  const fil = salon.isThread?.() ? salon : null; // dans un fil, le webhook appartient au salon parent
  const wh = await webhookOwner(fil ? salon.parent : salon);
  const envoi = {
    content: texte || undefined,
    username: cfg.ownerNom,
    avatarURL: cfg.ownerAvatar || salon.guild.iconURL({ size: 256 }) || undefined,
    files: fichier ? [{ attachment: fichier.url, name: fichier.name }] : [],
    allowedMentions: { parse: ['users', 'roles', 'everyone'] },
    ...(fil && { threadId: fil.id }),
  };
  try {
    await wh.send(envoi);
  } catch (e) {
    if (e.code !== 10015) throw e; // 10015 : webhook supprimé entre-temps → on en recrée un
    webhooksOwner.delete(wh.channelId);
    await (await webhookOwner(fil ? salon.parent : salon)).send(envoi);
  }
}

// Rôle VA donné quand un membre clique sur « Je suis prêt, créer mon salon » (création de son salon d'accueil).
// Renvoie true si le rôle vient d'être donné.
let avisRoleVA = false; // le problème de permission n'est signalé qu'une fois
async function donnerRoleVA(member, raison = 'Clic sur « Je suis prêt, créer mon salon » : rôle VA') {
  if (member.user.bot || member.guild.id !== cfg.guildId || member.roles.cache.has(cfg.vaRoleId)) return false;
  try {
    await member.roles.add(cfg.vaRoleId, raison);
    console.log(`🎭 Rôle VA donné à ${member.user.tag}`);
    return true;
  } catch (e) {
    console.error('Rôle VA automatique :', e.message);
    if (avisRoleVA) return false;
    avisRoleVA = true;
    await log(`⚠️ Je n’ai pas pu donner le rôle VA à ${member} (${e.message}).\n` +
      '➡️ *Paramètres du serveur → Rôles* : donne au rôle du bot la permission **Gérer les rôles**, puis **glisse le rôle du bot au-dessus du rôle VA** dans la liste.');
    return false;
  }
}

client.on('guildMemberAdd', (member) => {
  nouveauMembre(member).catch((e) => console.error('Parrainage :', e.message));
});
client.on('inviteCreate', (inv) => { usagesInvitations.set(inv.code, inv.uses || 0); });
client.on('inviteDelete', (inv) => { usagesInvitations.delete(inv.code); });

// ---------- Commandes et boutons ----------
client.on('interactionCreate', async (interaction) => {
  try {
    // ===== /stats-va : liste de TOUS les VA qui ont un lien (la liste de Discord ne montre que
    // les membres qui voient le salon, donc pas les VA dans #bot-admin) =====
    if (interaction.isAutocomplete()) {
      if (interaction.commandName !== 'stats-va' || !estAdmin(interaction.member)) return interaction.respond([]);
      const tape = normaliserNom(interaction.options.getFocused());
      const vus = new Set();
      const choix = Object.entries(liensVA)
        .map(([cle, info]) => ({ id: cle.split(':')[0], nom: String(info.nom || cle) }))
        .filter((v) => !vus.has(v.id) && vus.add(v.id) && normaliserNom(v.nom).includes(tape))
        .sort((a, b) => a.nom.localeCompare(b.nom, 'fr'))
        .slice(0, 25)
        .map((v) => ({ name: v.nom.slice(0, 100), value: v.id }));
      return interaction.respond(choix);
    }

    // ===== Commandes admin =====
    if (interaction.isChatInputCommand()) {
      const nom = interaction.commandName;

      if (nom === 'owner') {
        if (!estAdmin(interaction.member)) {
          return interaction.reply({ content: '⛔ Commande réservée aux admins.', flags: MessageFlags.Ephemeral });
        }
        const texte = (interaction.options.getString('message') || '').replace(/\\n/g, '\n').trim();
        const fichier = interaction.options.getAttachment('fichier');
        if (!texte && !fichier) {
          return interaction.reply({ content: '✏️ Écris un **message** ou joins un **fichier**.', flags: MessageFlags.Ephemeral });
        }
        await interaction.deferReply({ flags: MessageFlags.Ephemeral }); // invisible pour les autres
        try {
          await envoyerCommeOwner(interaction.channel, texte, fichier);
          return interaction.editReply(`✅ Envoyé au nom de **${cfg.ownerNom}**.`);
        } catch (e) {
          console.error('/owner :', e.message);
          return interaction.editReply(e.code === 50013
            ? '❌ Il manque une permission au bot : *Paramètres du serveur → Rôles* → rôle du bot → active **Gérer les webhooks**.'
            : `❌ Envoi impossible : ${e.message}`);
        }
      }

      if (nom === 'test-shortio') {
        if (!estAdmin(interaction.member)) {
          return interaction.reply({ content: '⛔ Commande réservée aux admins.', flags: MessageFlags.Ephemeral });
        }
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        if (!cfg.shortioKey || !cfg.shortioDomain) {
          return interaction.editReply('⚠️ Short.io n’est pas configuré (SHORTIO_API_KEY ou SHORTIO_DOMAIN vide).');
        }
        const rapport = await testShortio();
        for (const [i, morceau] of decouperMessage(rapport).entries()) {
          if (i === 0) await interaction.editReply({ content: morceau, allowedMentions: { parse: [] } });
          else await interaction.followUp({ content: morceau, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
        }
        return;
      }

      if (nom === 'reparer-liens') {
        if (!estAdmin(interaction.member)) {
          return interaction.reply({ content: '⛔ Commande réservée aux admins.', flags: MessageFlags.Ephemeral });
        }
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        if (!cfg.shortioKey || !cfg.shortioDomain) {
          return interaction.editReply('⚠️ Short.io n’est pas configuré (SHORTIO_API_KEY ou SHORTIO_DOMAIN vide).');
        }
        await interaction.editReply('🔧 Vérification des liens en cours…');
        const rapport = await reparerLiens(interaction.guild);
        for (const [i, morceau] of decouperMessage(rapport).entries()) {
          if (i === 0) await interaction.editReply({ content: morceau, allowedMentions: { parse: [] } });
          else await interaction.followUp({ content: morceau, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
        }
        await log(`🔧 ${interaction.user} a lancé /reparer-liens.`).catch(() => {});
        return;
      }

      if (nom === 'radar') {
        if (!estAdmin(interaction.member)) {
          return interaction.reply({ content: '⛔ Commande réservée aux admins.', flags: MessageFlags.Ephemeral });
        }
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        if (!cfg.shortioKey) return interaction.editReply('⚠️ Short.io n’est pas configuré (SHORTIO_API_KEY vide).');
        try {
          const { embed } = await rapportRadar('today');
          return interaction.editReply({ embeds: [embed], components: [boutonsRadar('today')], allowedMentions: { parse: [] } });
        } catch (e) {
          console.error('Radar :', e.message);
          return interaction.editReply(`❌ Radar indisponible : ${e.message}`);
        }
      }

      if (nom === 'sauvegarde' || nom === 'restaurer') {
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
          return interaction.reply({ content: '⛔ Réservé aux admins.', flags: MessageFlags.Ephemeral });
        }
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        if (nom === 'sauvegarde') {
          const sauvegarde = sauvegardeComplete();
          const nb = Object.keys(sauvegarde.fichiers).length;
          return interaction.editReply({
            content: `💾 Sauvegarde de **${nb} fichier(s)** de données. Garde ce fichier : pour le remettre, tape \`/restaurer\` et joins-le.`,
            files: [{ attachment: Buffer.from(JSON.stringify(sauvegarde, null, 2)), name: `sauvegarde-bot-${ymd(Date.now())}.json` }],
          });
        }
        const piece = interaction.options.getAttachment('fichier');
        if (!piece.name.toLowerCase().endsWith('.json') || piece.size > 20 * 1024 * 1024) {
          return interaction.editReply('❌ Joins le fichier **.json** obtenu avec `/sauvegarde`.');
        }
        let noms;
        try {
          const reponse = await fetch(piece.url);
          if (!reponse.ok) throw new Error(`téléchargement impossible (${reponse.status})`);
          noms = await restaurerSauvegarde(JSON.parse(await reponse.text()));
        } catch (e) {
          if (restaurationEnCours) { // une partie a pu être écrite : on redémarre quand même pour repartir d'un état propre
            await interaction.editReply(`❌ Restauration interrompue (${e.message}). Le bot redémarre, refais \`/restaurer\`.`);
            setTimeout(() => process.exit(1), 1500);
            return;
          }
          return interaction.editReply(`❌ Fichier refusé : ${e.message}.`);
        }
        await interaction.editReply(`✅ **${noms.length} fichier(s)** restauré(s) : ${noms.join(', ')}.\n🔄 Le bot redémarre pour les charger (environ 30 secondes).`);
        await log(`💾 ${interaction.user} a restauré une sauvegarde (${noms.length} fichier(s)). Redémarrage du bot.`).catch(() => {});
        setTimeout(() => process.exit(1), 1500); // code 1 : Railway (et le lanceur du PC) relancent le bot
        return;
      }

      if (nom === 'installer-accueil') {
        // Retrouve un salon par son nom (sans tenir compte des accents, emojis ou tirets) → mention cliquable
        const simplifier = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
        const mentionSalon = (nomSalon) => {
          const cible = simplifier(nomSalon);
          const salon = interaction.guild.channels.cache.find((c) => c.type === ChannelType.GuildText && simplifier(c.name) === cible)
            || interaction.guild.channels.cache.find((c) => c.type === ChannelType.GuildText && simplifier(c.name).includes(cible));
          return salon ? `<#${salon.id}>` : `#${nomSalon}`;
        };
        const bouton = new ButtonBuilder().setCustomId('accueil_start').setLabel('Je suis prêt, créer mon salon').setEmoji('🚀').setStyle(ButtonStyle.Success);
        const message = await interaction.channel.send({
          content:
            '👋 **BIENVENUE DANS L’AGENCE !**\n\n' +
            'Tu viens d’arriver sur le serveur, on est ravis de t’accueillir 🎉\n\n' +
            '📌 **Avant de commencer :**\n' +
            '1️⃣ Fais le tour des salons pour te repérer\n' +
            `2️⃣ Lis bien ${mentionSalon('comment-ça-marche')} et ${mentionSalon('rémunération')}\n` +
            '3️⃣ Si tout te convient et que tu es prêt à travailler, clique sur le bouton ci-dessous\n\n' +
            '🔒 **Et ensuite ?**\n' +
            'Un **salon privé à ton nom** est créé automatiquement. Un manager t’y accueille : il te présente le travail, te donne ton lien de suivi et répond à toutes tes questions. Seuls toi et l’équipe y avez accès.\n\n' +
            '⚠️ Ne clique que si tu es vraiment prêt à commencer. Un seul salon par personne.\n\n' +
            '👇 **Prêt à travailler ?**',
          components: [new ActionRowBuilder().addComponents(bouton)],
        });
        await message.react('❤️').catch(() => {});
        return interaction.reply({ content: '✅ Message d’accueil installé.', flags: MessageFlags.Ephemeral });
      }

      if (nom === 'installer-posting') {
        const marche = interaction.options.getString('marche').toUpperCase();
        // Modèle demandé, sans repli sur le modèle 1 : un modèle non configuré est refusé
        const numDemande = interaction.options.getInteger('modele') || modeleDuSalon(interaction.channel);
        const modele = cfg.modeles.find((m) => m.num === numDemande);
        if (!modele) {
          return interaction.reply({ content: `Modèle ${numDemande} pas encore configuré : ajoute MODELE${numDemande}_STOCK_CHANNEL_ID dans Railway`, flags: MessageFlags.Ephemeral });
        }
        // Modèle 1 : « poster:US » comme avant (les anciens boutons continuent de marcher) ; modèle 2 : « poster:US:2 »
        const bouton = new ButtonBuilder().setCustomId(modele.num === 1 ? `poster:${marche}` : `poster:${marche}:${modele.num}`)
          .setLabel('Je veux poster').setStyle(ButtonStyle.Primary);
        await interaction.channel.send({
          content: `🎬 **${plusieursModeles() && modele.nom ? `${modele.nom} — ` : ''}Marché ${marche}** — Clique pour recevoir une vidéo nettoyée à poster :`,
          components: [new ActionRowBuilder().addComponents(bouton)],
        });
        return interaction.reply({ content: `✅ Bouton de posting installé (${modele.nom || `modèle ${modele.num}`}, vidéos du salon <#${modele.stockChannelId}>).`, flags: MessageFlags.Ephemeral });
      }

      if (nom === 'installer-tracking') {
        const marche = interaction.options.getString('marche').trim().toUpperCase();
        // Modèle demandé, sans repli sur le modèle 1 : un modèle non configuré est refusé
        const numDemande = interaction.options.getInteger('modele') || modeleDuSalon(interaction.channel);
        const modele = cfg.modeles.find((m) => m.num === numDemande);
        if (!modele) {
          return interaction.reply({ content: `Modèle ${numDemande} pas encore configuré : ajoute MODELE${numDemande}_STOCK_CHANNEL_ID dans Railway`, flags: MessageFlags.Ephemeral });
        }
        const bouton = new ButtonBuilder().setCustomId(modele.num === 1 ? `tracking:${marche}` : `tracking:${marche}:${modele.num}`)
          .setLabel('Reçois mon lien tracking').setEmoji('🔗').setStyle(ButtonStyle.Primary);
        await interaction.channel.send({
          content: `🔗 **Lien tracking${plusieursModeles() && modele.nom ? ` — ${modele.nom}` : ''}**\nClique pour recevoir **ton lien personnel** à mettre en bio / story. C’est toujours le même (un seul lien par VA, pour tous les marchés) : chaque clic dessus est compté pour toi.`,
          components: [new ActionRowBuilder().addComponents(bouton)],
        });
        return interaction.reply({ content: `✅ Bouton de lien tracking installé (${modele.nom || `modèle ${modele.num}`}).`, flags: MessageFlags.Ephemeral });
      }

      if (nom === 'installer-clics') {
        const boutons = [
          ['clics:today', 'Aujourd’hui', '📅', ButtonStyle.Primary],
          ['clics:yesterday', 'Hier', '🕐', ButtonStyle.Secondary],
          ['clics:cycle', 'Cycle actuel', '📆', ButtonStyle.Success],
          ['clics:dernier', 'Dernier cycle payé', '💰', ButtonStyle.Success],
          ['clics:refresh', 'Actualiser', '🔄', ButtonStyle.Secondary],
        ].map(([id, label, emoji, style]) => new ButtonBuilder().setCustomId(id).setLabel(label).setEmoji(emoji).setStyle(style));
        await interaction.channel.send({
          content:
            '📊 **CONSULTER MES CLICS**\n\n' +
            'Bienvenue dans votre espace statistiques.\n\n' +
            'Utilisez les boutons ci-dessous pour consulter vos clics Short.io :\n\n' +
            '📅 **Aujourd’hui** → statistiques du jour\n' +
            '🕐 **Hier** → statistiques de la veille\n' +
            '📆 **Cycle actuel** → lundi jusqu’à aujourd’hui\n' +
            '💰 **Dernier cycle payé** → lundi → dimanche précédent\n' +
            '🔄 **Actualiser** → mettre à jour les statistiques\n\n' +
            'Les résultats sont affichés **uniquement pour vous**.',
          components: [new ActionRowBuilder().addComponents(boutons)],
        });
        return interaction.reply({ content: '✅ Message « Consulter mes clics » installé.', flags: MessageFlags.Ephemeral });
      }

      if (nom === 'installer-parrainage') {
        const boutons = [
          ['parrainage:lien', 'Mon lien de parrainage', '🔗', ButtonStyle.Primary],
          ['parrainage:choisir', 'Choisir mon parrain', '🤝', ButtonStyle.Secondary],
          ['parrainage:filleuls', 'Mes filleuls', '👥', ButtonStyle.Secondary],
          ['parrainage:reclamer', 'Réclamer mon bonus', '💰', ButtonStyle.Success],
        ].map(([id, label, emoji, style]) => new ButtonBuilder().setCustomId(id).setLabel(label).setEmoji(emoji).setStyle(style));
        await interaction.channel.send({
          content:
            '🤝 **PARRAINAGE**\n\n' +
            'Bienvenue dans l’espace parrainage.\n\n' +
            '🔗 **Mon lien de parrainage** → ton lien personnel à partager : ceux qui rejoignent avec deviennent automatiquement tes filleuls\n' +
            '🤝 **Choisir mon parrain** → tu as été parrainé sans lien ? Choisis ton parrain (un seul choix).\n' +
            '👥 **Mes filleuls** → suis les liens et les clics de tes filleuls\n' +
            `💰 **Réclamer mon bonus** → dès qu’un filleul atteint ${cfg.parrainageSeuil} clics éligibles, tu gagnes ${primeLisible()}\n\n` +
            'Les résultats sont affichés **uniquement pour toi**.',
          components: [new ActionRowBuilder().addComponents(boutons)],
        });
        return interaction.reply({ content: '✅ Bouton de parrainage installé.', flags: MessageFlags.Ephemeral });
      }

      if (nom === 'parrain') {
        const filleul = interaction.options.getMember('filleul');
        const parrain = interaction.options.getMember('parrain');
        if (!filleul) return interaction.reply({ content: '😕 Ce membre n’est pas sur le serveur.', flags: MessageFlags.Ephemeral });
        if (!parrain) {
          const avait = parrainage.filleuls[filleul.id];
          delete parrainage.filleuls[filleul.id];
          await sauverParrainage();
          return interaction.reply({ content: avait ? `✅ ${filleul} n’a plus de parrain (c’était <@${avait.parrain}>).` : `ℹ️ ${filleul} n’avait pas de parrain.`, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
        }
        if (parrain.id === filleul.id) return interaction.reply({ content: '⛔ Un VA ne peut pas être son propre parrain.', flags: MessageFlags.Ephemeral });
        if (parrainage.filleuls[parrain.id]?.parrain === filleul.id) return interaction.reply({ content: '⛔ Impossible : ces deux VA se parraineraient l’un l’autre.', flags: MessageFlags.Ephemeral });
        parrainage.filleuls[filleul.id] = { parrain: parrain.id, nom: filleul.displayName, nomParrain: parrain.displayName, date: parrainage.filleuls[filleul.id]?.date || new Date().toISOString(), manuel: true, prime: parrainage.filleuls[filleul.id]?.prime };
        await sauverParrainage();
        await log(`🤝 ${interaction.user} a défini ${parrain} comme parrain de ${filleul}.`);
        return interaction.reply({ content: `✅ ${parrain} est maintenant le parrain de ${filleul}.`, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
      }

      if (nom === 'parrainages') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const [premier, ...suite] = decouperMessage(await bilanParrainage(interaction.options.getString('periode') || 'cycle'));
        await interaction.editReply({ content: premier, allowedMentions: { parse: [] } });
        for (const morceau of suite) await interaction.followUp({ content: morceau, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
        return;
      }

      if (nom === 'stock') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const n = await texteStock();
        return interaction.editReply(`📦 Vidéos dans le stock : ${n}. Elles restent disponibles après l’envoi : chaque VA reçoit d’abord celles qu’il n’a jamais eues.`);
      }

      if (nom === 'bilan') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        return interaction.editReply(await envoyerBilan(false));
      }

      if (nom === 'stats-va') {
        if (!estAdmin(interaction.member)) {
          return interaction.reply({ content: '⛔ Commande réservée aux admins.', flags: MessageFlags.Ephemeral });
        }
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        // « va » = id Discord choisi dans la liste, ou un nom tapé à la main
        const saisie = (interaction.options.getString('va') || '').trim();
        let idVA = null;
        if (saisie) {
          const entrees = Object.entries(liensVA);
          const trouve = entrees.find(([cle]) => cle.startsWith(`${saisie}:`))
            || entrees.find(([, info]) => normaliserNom(info.nom) === normaliserNom(saisie))
            || entrees.find(([, info]) => normaliserNom(info.nom).includes(normaliserNom(saisie)));
          if (!trouve) return interaction.editReply(`😕 Aucun VA avec un lien ne correspond à « ${saisie} ». Choisis un nom dans la liste.`);
          idVA = trouve[0].split(':')[0];
        }
        const [premier, ...suite] = decouperMessage(await statPeriode(interaction.options.getString('periode') || 'cycle', idVA));
        await interaction.editReply({ content: premier, allowedMentions: { parse: [] } });
        for (const morceau of suite) await interaction.followUp({ content: morceau, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
        return;
      }

      if (nom === 'stats') {
        if (!estAdmin(interaction.member)) {
          return interaction.reply({ content: '⛔ Commande réservée aux admins.', flags: MessageFlags.Ephemeral });
        }
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const [premier, ...suite] = decouperMessage(await bilanClics(interaction.options.getString('jour') || 'today', { avecAbonnes: true }));
        await interaction.editReply({ content: premier, allowedMentions: { parse: [] } });
        for (const morceau of suite) await interaction.followUp({ content: morceau, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
        return;
      }
    }

    // ===== Liste « Choisir mon parrain » : le VA a sélectionné son parrain =====
    if (interaction.isUserSelectMenu() && interaction.customId === 'parrainage:choix') {
      if (!estVA(interaction.member)) {
        return interaction.update({ content: '⛔ Réservé aux VA.', components: [] });
      }
      const cible = await interaction.guild.members.fetch(interaction.values[0]).catch(() => null);
      return interaction.update({ content: await choisirParrain(interaction.member, cible), components: [], allowedMentions: { parse: [] } });
    }

    if (!interaction.isButton()) return;

    // ===== Bouton d'accueil : crée un salon privé =====
    if (interaction.customId === 'accueil_start') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const guild = interaction.guild;
      const user = interaction.user;

      // Rôle VA donné dès le clic (même pour quelqu'un qui a déjà son salon)
      const roleDonne = await donnerRoleVA(interaction.member, 'Clic sur « Je suis prêt, créer mon salon » : rôle VA');
      const texteRole = roleDonne ? '\n🎭 Tu as maintenant le rôle **VA**.' : '';

      // On redemande la liste à Discord : un salon supprimé ne doit plus compter
      const salons = await guild.channels.fetch();
      const existant = salons.find((c) => c?.topic === `accueil:${user.id}`);
      if (existant) return interaction.editReply(`Tu as déjà ton salon : ${existant}${texteRole}`);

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
      return interaction.editReply(`✅ Ton salon privé est prêt : ${salon}${texteRole}`);
    }

    // ===== Boutons du radar des faux clics (admins) : Aujourd'hui / 7 jours / 30 jours =====
    if (interaction.customId.startsWith('radar:')) {
      if (!estAdmin(interaction.member)) {
        return interaction.reply({ content: '⛔ Réservé aux admins.', flags: MessageFlags.Ephemeral });
      }
      const choix = interaction.customId.split(':')[1];
      if (!PERIODES_RADAR[choix]) return interaction.deferUpdate();
      await interaction.deferUpdate();
      try {
        const { embed } = await rapportRadar(choix);
        return interaction.editReply({ embeds: [embed], components: [boutonsRadar(choix)], allowedMentions: { parse: [] } });
      } catch (e) {
        console.error('Radar :', e.message);
        return interaction.followUp({ content: `❌ Radar indisponible : ${e.message}`, flags: MessageFlags.Ephemeral });
      }
    }

    // ===== Boutons « Consulter mes clics » : chiffres du VA, visibles par lui seul =====
    if (interaction.customId.startsWith('clics:')) {
      if (!estVA(interaction.member)) {
        return interaction.reply({ content: '⛔ Ces boutons sont réservés aux VA.', flags: MessageFlags.Ephemeral });
      }
      const [, action, choixActualise] = interaction.customId.split(':');
      const dernier = anticlicStats.get(interaction.user.id) || 0;
      if (Date.now() - dernier < 5_000) {
        return interaction.reply({ content: '⏳ Attends quelques secondes entre deux demandes.', flags: MessageFlags.Ephemeral });
      }
      anticlicStats.set(interaction.user.id, Date.now());
      if (action === 'refresh' && CHOIX_CLICS.includes(choixActualise)) {
        // « Actualiser » sous une réponse déjà affichée : on met à jour cette réponse
        await interaction.deferUpdate();
        return interaction.editReply(await mesClics(interaction.member, choixActualise, true));
      }
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const choix = CHOIX_CLICS.includes(action) ? action : 'today'; // « Actualiser » du message principal = aujourd'hui, à jour
      return interaction.editReply(await mesClics(interaction.member, choix, action === 'refresh'));
    }

    // ===== Bouton « Mon lien de parrainage » =====
    if (interaction.customId === 'parrainage:lien') {
      if (!estVA(interaction.member)) {
        return interaction.reply({ content: '⛔ Ce bouton est réservé aux VA.', flags: MessageFlags.Ephemeral });
      }
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const lien = await lienParrainage(interaction.member);
      if (!lien) return interaction.editReply('😕 Le parrainage n’est pas encore prêt (permission manquante). Les admins sont prévenus.');
      const nb = Object.values(parrainage.filleuls).filter((x) => x.parrain === interaction.user.id).length;
      return interaction.editReply({ embeds: [new EmbedBuilder().setColor(0x57f287).setTitle('🤝 Ton lien de parrainage')
        .setDescription(`**${lien}**\n\nEnvoie ce lien à la personne que tu veux faire entrer dans l’agence. Elle doit rejoindre le serveur **avec ce lien**.\nC’est **toujours le même** : tu peux recliquer sur le bouton pour le retrouver.\n\n👥 Filleuls pour l’instant : **${nb}**`)] });
    }

    // ===== Autres boutons du parrainage (réponses visibles par le VA seul) =====
    if (['parrainage:choisir', 'parrainage:filleuls', 'parrainage:reclamer'].includes(interaction.customId)) {
      if (!estVA(interaction.member)) {
        return interaction.reply({ content: '⛔ Ce bouton est réservé aux VA.', flags: MessageFlags.Ephemeral });
      }
      if (interaction.customId === 'parrainage:choisir') {
        const deja = parrainage.filleuls[interaction.user.id];
        if (deja) {
          return interaction.reply({ content: `ℹ️ Tu as déjà un parrain : <@${deja.parrain}>. Ce choix ne peut pas être changé (en cas d’erreur, demande à un admin).`, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
        }
        const liste = new UserSelectMenuBuilder().setCustomId('parrainage:choix').setPlaceholder('Choisis ton parrain').setMinValues(1).setMaxValues(1);
        return interaction.reply({
          content: '🤝 Qui t’a fait entrer dans l’agence ? Choisis ton parrain dans la liste.\n⚠️ **Un seul choix, définitif.**',
          components: [new ActionRowBuilder().addComponents(liste)],
          flags: MessageFlags.Ephemeral,
        });
      }
      const dernier = anticlicStats.get(interaction.user.id) || 0;
      if (Date.now() - dernier < 5_000) {
        return interaction.reply({ content: '⏳ Attends quelques secondes entre deux demandes.', flags: MessageFlags.Ephemeral });
      }
      anticlicStats.set(interaction.user.id, Date.now());
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      if (interaction.customId === 'parrainage:filleuls') {
        return interaction.editReply({ ...(await mesFilleuls(interaction.member)), allowedMentions: { parse: [] } });
      }
      return interaction.editReply({ content: await reclamerBonus(interaction.member), allowedMentions: { parse: [] } });
    }

    // ===== Bouton « Reçois mon lien tracking » : donne le lien Short.io personnel du VA =====
    if (interaction.customId.startsWith('tracking:')) {
      const [, marche, numModele] = interaction.customId.split(':');
      const modele = modeleNum(numModele || 1);
      const nomM = plusieursModeles() ? ` — ${modele.nom || `modèle ${modele.num}`}` : '';
      if (!estVA(interaction.member)) {
        return interaction.reply({ content: '⛔ Ce bouton est réservé aux VA.', flags: MessageFlags.Ephemeral });
      }
      if (!cfg.shortioKey || !modele.shortioDomain || !(modele.lienDestination || telegramPret(modele.num))) {
        return interaction.reply({ content: '⚠️ Les liens tracking ne sont pas encore configurés. Préviens un admin.', flags: MessageFlags.Ephemeral });
      }
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const { lien, nouveau } = await lienDuVA(interaction.member, marche, modele.num);
      if (!lien) {
        await log(`⚠️ Impossible de créer le lien tracking de ${interaction.user} (${marche}${nomM}) : Short.io ne répond pas.`);
        return interaction.editReply('😕 Impossible de créer ton lien pour le moment. Réessaie dans quelques minutes, les admins sont prévenus.');
      }
      if (nouveau) await log(`🔗 Nouveau lien tracking pour ${interaction.user} (${marche}${nomM}) : ${lien}`);
      const embed = new EmbedBuilder().setColor(0x5865f2).setTitle(`🔗 Ton lien tracking${nomM}`)
        .setDescription(
          `**${lien}**\n\n` +
          'Mets ce lien dans ta **bio** ou tes **stories**. C’est **toujours le même** : garde-le, tu peux recliquer sur le bouton pour le retrouver.\n' +
          'Chaque clic dessus est compté pour toi dans le bilan des clics.'
        );
      return interaction.editReply({ embeds: [embed] });
    }

    // ===== Bouton « Je veux poster » : donne une vidéo =====
    if (interaction.customId.startsWith('poster:')) {
      const [, marche, numModele] = interaction.customId.split(':');
      const modele = modeleNum(numModele || 1);
      const nomM = plusieursModeles() ? `${modele.nom || `modèle ${modele.num}`}, ` : '';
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
        const dispo = await videosDisponibles(modele.num);
        if (!dispo.length) return null;
        const video = choisirVideo(dispo, interaction.user.id);
        const dejaEue = !!dejaRecue(video, interaction.user.id);
        await video.prendre(interaction.member.displayName);
        await noterEnvoi(video, interaction.user.id);
        // Vidéos que ce VA n'a encore jamais reçues
        const restant = dispo.filter((v) => !dejaRecue(v, interaction.user.id)).length;
        return { video, restant, dejaEue };
      });

      if (!resultat) {
        await log(`🚨 <@&${cfg.adminRoleId}> Plus aucune vidéo en stock${plusieursModeles() ? ` pour ${modele.nom || `le modèle ${modele.num}`} (<#${modele.stockChannelId}>)` : ''} ! (${interaction.user} vient d’en demander une)`);
        return interaction.editReply('😕 Plus de vidéo disponible pour le moment. Les admins sont prévenus.');
      }

      const { video, restant, dejaEue } = resultat;
      const nomVA = interaction.member.displayName;
      await interaction.editReply('🧼 Nettoyage de ta vidéo en cours… (quelques secondes)');

      const dossier = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'bot-video-'));
      try {
        const entree = path.join(dossier, 'originale');
        let propre = null;
        let raisonEchec = '';
        try {
          await telecharger(video.url, entree);
          const res = await nettoyerFichier(entree, dossier).catch((e) => ({ fichier: null, raison: e.message }));
          propre = res.fichier;
          if (!propre) {
            raisonEchec = res.raison;
            console.error('Nettoyage :', raisonEchec);
          }
        } catch (e) {
          raisonEchec = `téléchargement impossible : ${e.message}`;
          console.error('Téléchargement :', e.message);
          if (video.estLien) {
            // Lien cassé : la vidéo retourne dans le stock pour qu'un admin la corrige
            try {
              await video.remettre();
              if (!dejaEue) await annulerEnvoi(video, interaction.user.id);
            } catch (err) { console.error('Remise en stock :', err.message); }
            anticlic.delete(interaction.user.id);
            await log(`⚠️ lien invalide : ${video.origine} (${e.message}) — demandé par ${interaction.user}. ${video.apresErreur || 'La vidéo est remise dans le stock : corrige ou supprime ce message.'}`);
            return await interaction.editReply('😕 Impossible de récupérer cette vidéo (lien invalide). Les admins sont prévenus.');
          }
        }
        // Le lien du MÊME modèle que la vidéo (les fans de la modèle 2 vont sur le canal de la modèle 2)
        const { lien, nouveau: lienNouveau } = await lienDuVA(interaction.member, marche, modele.num);

        const embed = new EmbedBuilder().setColor(0x57f287).setTitle(`🎬 Ta vidéo (${nomM}marché ${marche})`)
          .setDescription(
            (propre
              ? 'Ta vidéo est en pièce jointe : télécharge-la, puis publie-la.\n'
              : '⚠️ La vidéo n’a pas pu être nettoyée : voici l’originale. Télécharge-la avec le bouton ci-dessous, puis publie-la.\n') +
            (video.legende ? `\n📝 **Légende proposée :**\n${video.legende}\n` : '') +
            (lien ? `\n🔗 **Ton lien perso à mettre en bio / story (toujours le même) :** ${lien}` : '') +
            '\n\n📱 **Sur téléphone :** appuie sur le bouton **⬇️ Télécharger la vidéo** : elle s’ouvre dans ton navigateur, ' +
            'appuie longuement dessus (ou sur le bouton de partage) → **Enregistrer la vidéo**.' +
            '\n⏳ Ce message disparaît dans 10 min : télécharge la vidéo maintenant.'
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
        await log(`📹 ${interaction.user} a pris une vidéo (${nomM}marché ${marche}) ${propre ? '🧼' : `⚠️ non nettoyée (${raisonEchec || 'raison inconnue'})`}${dejaEue ? ' (♻️ il l’avait déjà reçue)' : ''}${lien ? ` — lien : ${lien}${lienNouveau ? ' (🆕 nouveau lien créé)' : ''}` : ''} — encore **${restant}** vidéo(s) jamais reçue(s) par ce VA`);
        // Au plus une alerte par VA et par jour
        if (restant <= cfg.alerteStock && !alertesStock.has(`${interaction.user.id}:${modele.num}`)) {
          alertesStock.add(`${interaction.user.id}:${modele.num}`);
          await log(restant === 0
            ? `🔁 ${interaction.user} a reçu toutes les vidéos du stock${plusieursModeles() ? ` de ${modele.nom}` : ""} : la distribution recommence depuis le début pour lui (nouvelles copies nettoyées). Ajoute des vidéos dans <#${modele.stockChannelId}> si tu veux de la nouveauté.`
            : `⚠️ <@&${cfg.adminRoleId}> Stock bas${plusieursModeles() ? ` (${modele.nom})` : ""} : ${interaction.user} n’a plus que **${restant}** vidéo(s) qu’il n’a jamais reçue(s). Ensuite la distribution recommencera depuis le début pour lui.`);
        }
        // Message « visible par toi seul » (personne d'autre ne le voit), supprimé au bout de 10 min.
        // Sur téléphone, Discord ne permet pas d'enregistrer une vidéo de ce type de message : on ajoute un bouton
        // « Télécharger la vidéo » qui l'ouvre dans le navigateur, d'où on peut l'enregistrer.
        const envoye = await interaction.editReply(reponse);
        const fichierEnvoye = propre && envoye.attachments?.first();
        if (fichierEnvoye) {
          const boutonDl = new ButtonBuilder().setLabel('Télécharger la vidéo').setEmoji('⬇️').setStyle(ButtonStyle.Link).setURL(fichierEnvoye.url);
          await interaction.editReply({ components: [new ActionRowBuilder().addComponents(boutonDl)] })
            .catch((e) => console.error('Bouton de téléchargement :', e.message));
        }
        setTimeout(() => interaction.deleteReply().catch(() => {}), DUREE_VIE_MESSAGE_VIDEO);
        return;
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