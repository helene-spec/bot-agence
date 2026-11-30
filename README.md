# 🤖 Guide d'installation du bot de l'agence (pour débutante)

Ce guide te prend par la main, étape par étape. Compte **environ 1 heure** la première fois. Tu n'as **pas besoin de savoir coder** : tu vas seulement copier-coller des choses.

## Ce que fait le bot

| Fonction | Comment ça marche |
|---|---|
| 👋 **Accueil** | Un nouvel arrivant clique sur « Je suis prêt, créer mon salon » → un salon privé est créé pour lui, visible uniquement par lui et les admins. |
| 🎬 **Distribution des vidéos** | Tu déposes tes vidéos (fichier ou lien) dans un salon caché `videos-stock`. Un VA clique sur « Je veux poster » → il reçoit une vidéo nettoyée. **Les vidéos restent dans le stock** : chaque VA reçoit d'abord celles qu'il n'a jamais eues (les moins données en premier). Le ✅ du bot indique qu'une vidéo a déjà été donnée au moins une fois. |
| 🧼 **Nettoyage des vidéos** | Avant l'envoi, le bot efface les métadonnées (date, appareil, GPS…), rend chaque copie unique (variations invisibles) et l'envoie en pièce jointe (moins de 10 Mo). |
| 🔗 **Liens Short.io** (facultatif) | Chaque VA reçoit **un seul** lien de suivi personnel (le même pour tous les marchés), toujours le même, à mettre en bio. |
| ⏰ **Rappel quotidien** | Chaque jour à l'heure choisie, le bot mentionne @VA pour rappeler de publier. |
| 📊 **Bilan quotidien** | Chaque soir, dans `bot-admin` : combien de vidéos chaque VA a prises, et **qui n'a rien pris**. |
| ⚠️ **Alerte stock** | Le bot te prévient quand un VA n'a presque plus de vidéos qu'il n'a jamais reçues. |

---

## Étape 1 — Préparer ton serveur Discord (15 min)

### 1.1 Créer les rôles
*Paramètres du serveur → Rôles → Créer un rôle*
- **Admin**
- **VA** → dans ses réglages, active **« Autoriser tout le monde à @mentionner ce rôle »**

### 1.2 Créer les salons

| Salon | Qui le voit |
|---|---|
| `commence-ici` | Tout le monde |
| `posting-fr` | VA + Admin |
| `videos-stock` | **Admin seulement** (c'est ta réserve de vidéos) |
| `bot-admin` | **Admin seulement** (le bot y écrit ses rapports) |
| Une **catégorie** `Accueil` | Admin seulement (les salons privés des arrivants y seront rangés) |

Pour rendre un salon privé : roue ⚙️ du salon → *Permissions* → **@everyone** : « Voir le salon » ❌ → ajoute le rôle concerné avec « Voir le salon » ✅.

### 1.3 Activer le « Mode développeur » (pour copier les identifiants)
*Paramètres utilisateur (roue à côté de ton pseudo) → Avancés → Mode développeur* : **activé**.

Désormais, un **clic droit** sur un serveur, un rôle ou un salon affiche **« Copier l'identifiant »**. Ouvre un bloc-notes et note ces 7 identifiants :

```
GUILD_ID            = clic droit sur l'icône du serveur
ADMIN_ROLE_ID       = Paramètres → Rôles → clic droit sur Admin
VA_ROLE_ID          = Paramètres → Rôles → clic droit sur VA
STOCK_CHANNEL_ID    = clic droit sur #videos-stock
POSTING_CHANNEL_ID  = clic droit sur #posting-fr
LOG_CHANNEL_ID      = clic droit sur #bot-admin
ACCUEIL_CATEGORY_ID = clic droit sur la catégorie Accueil
```

---

## Étape 2 — Créer le bot sur Discord (10 min)

1. Va sur **https://discord.com/developers/applications** et connecte-toi.
2. Clique sur **New Application**, donne un nom (ex. « Bot Agence »), accepte, **Create**.
3. Menu de gauche → **Bot** :
   - Clique sur **Reset Token** → **Copier**. Colle-le dans ton bloc-notes sous `DISCORD_TOKEN`.
     ⚠️ **Ce token, c'est le mot de passe du bot. Ne le donne à personne, ne le poste nulle part.**
   - Plus bas, active ces **deux** interrupteurs puis **Save Changes** :
     - ✅ **Server Members Intent**
     - ✅ **Message Content Intent**
4. Menu de gauche → **OAuth2** → **URL Generator** :
   - Dans *Scopes*, coche **bot** et **applications.commands**
   - Dans *Bot Permissions*, coche **Administrator** (le plus simple)
   - Copie l'URL tout en bas, ouvre-la dans ton navigateur, choisis ton serveur → **Autoriser**.

Le bot apparaît maintenant dans ton serveur (hors ligne, c'est normal pour l'instant).

---

## Étape 3 — Installer le bot sur ton PC (10 min)

Le bot tourne sur ton ordinateur, gratuitement. **Il est en ligne seulement quand ton PC est allumé** et que la fenêtre du bot est ouverte.

1. Installe **Node.js** : va sur **https://nodejs.org**, télécharge la version **LTS**, puis lance l'installation (clique sur « Suivant » partout).
2. Dans le dossier du bot, ouvre le fichier **`.env`** avec le Bloc-notes (clic droit → *Ouvrir avec* → *Bloc-notes*) et remplis les valeurs notées aux étapes 1 et 2 :

```
DISCORD_TOKEN=ton_token
GUILD_ID=...
ADMIN_ROLE_ID=...
VA_ROLE_ID=...
STOCK_CHANNEL_ID=...
POSTING_CHANNEL_ID=...
LOG_CHANNEL_ID=...
ACCUEIL_CATEGORY_ID=...
HEURE_RAPPEL=10:00
HEURE_BILAN=23:00
FUSEAU=Europe/Paris
ALERTE_STOCK=5
```

   Si le fichier `.env` n'existe pas, copie `.env.example` et renomme la copie en `.env`.
   ⚠️ **Ne donne jamais ce fichier à personne : il contient le mot de passe du bot.**

3. Double-clique sur **`demarrer.bat`**. Une fenêtre noire s'ouvre (la première fois, elle installe ce qu'il faut pendant une minute). Tu dois voir :
   ```
   ✅ Bot connecté en tant que Bot Agence#1234
   ✅ Commandes installées
   ```
   🎉 Ton bot est en ligne (pastille verte dans Discord) !

**Laisse cette fenêtre ouverte** (tu peux la réduire). Si tu la fermes, le bot s'arrête. S'il plante, il redémarre tout seul au bout de 15 secondes.

---

## Étape 4 — Garder le bot allumé (5 min)

### 4.1 Empêcher la mise en veille
*Paramètres Windows → Système → Alimentation → Écran et mise en veille* : mets **« Mettre l'appareil en veille après »** sur **Jamais** (au moins quand le PC est branché). Tu peux laisser l'écran s'éteindre : ça ne gêne pas le bot.

### 4.2 Lancer le bot tout seul au démarrage du PC
1. Clic droit sur **`demarrer.bat`** → *Afficher d'autres options* → **Créer un raccourci**.
2. Appuie sur **Windows + R**, tape **`shell:startup`**, puis Entrée : un dossier s'ouvre.
3. Glisse le raccourci dans ce dossier.

Désormais, le bot se lance à chaque fois que tu allumes ton PC et que tu ouvres ta session.

> ⏰ Si ton PC est éteint à l'heure du rappel ou du bilan, ce message est sauté ce jour-là.

> 🕐 **Fuseau horaire** : `Europe/Paris` pour l'heure française, `America/New_York` pour la côte Est des États-Unis, `America/Los_Angeles` pour la côte Ouest.

---

## ☁️ Héberger le bot sur Railway (au lieu du PC)

Sur Railway, les fichiers du bot sont **effacés à chaque redéploiement**. Toutes ses données (vidéos déjà envoyées à chaque VA, liens Short.io des VA, parrainage, abonnés…) doivent donc être rangées sur un **Volume** (un petit disque qui reste).

**Ajouter le Volume (une seule fois)**
1. Dans ton projet Railway, fais **clic droit sur le service du bot** (ou le bouton **+ Create** en haut) → **Volume**, et choisis le service du bot.
2. **Mount path** : tape **`/data`**, puis valide.
3. Railway redéploie le bot. Rien d’autre à régler : le bot voit le Volume tout seul (variable `RAILWAY_VOLUME_MOUNT_PATH`).
4. Dans les logs du bot (*Deployments → View logs*), tu dois lire **« 💾 Données gardées dans : /data »**. Sans Volume, le bot te prévient dans `#bot-admin`.

**Transférer les données du PC vers Railway**
- Sur le bot qui a les données, tape **`/sauvegarde`** : il t’envoie un fichier `.json` (visible par toi seule).
- Sur Railway, tape **`/restaurer`** et joins ce fichier : le bot remplace ses données et redémarre tout seul (≈ 30 s).
- `/sauvegarde` sert aussi de copie de secours : fais-en une de temps en temps.

> ⚠️ Le bot ne doit tourner **qu’à un seul endroit** : si Railway est allumé, n’allume pas le bot sur le PC (sinon il répond en double).

---

## Étape 5 — Installer les boutons dans Discord (2 min)

1. Va dans `#commence-ici` et tape : **`/installer-accueil`** → Entrée
2. Va dans `#posting-fr` et tape : **`/installer-posting`** puis dans *marche* écris **FR** → Entrée

Les messages avec boutons apparaissent. Tu peux faire pareil dans un salon `posting-us` avec le marché **US**, etc.

---

## Utilisation au quotidien

**Ajouter des vidéos** : dans `#videos-stock`, envoie **une vidéo par message** : soit le fichier, soit un **lien** (Google Drive, Dropbox ou lien direct). Tu peux écrire une légende dans le même message, sur une autre ligne : le VA la recevra comme « légende proposée » (sans le lien).
- **Dossier Google Drive** : tu peux aussi coller le lien d’un **dossier** entier. Le bot donnera ses vidéos une par une (les images et sous-dossiers sont ignorés), et ajoutera tout seul celles que tu déposes plus tard dans le dossier. La légende écrite dans le message vaut pour toutes les vidéos du dossier.
- Google Drive : le fichier ou le dossier doit être partagé à « Tous les utilisateurs disposant du lien ».
- Les vidéos ne sont **pas retirées** après l'envoi : chaque copie est nettoyée (donc différente), et plusieurs VA peuvent recevoir la même vidéo. Le bot note qui a reçu quoi dans `donnees/videos-envoyees.json` pour qu'un VA reçoive toujours d'abord des vidéos qu'il n'a jamais eues. S'il les a toutes eues, il reçoit celle qu'il a eue il y a le plus longtemps (indiqué ♻️ dans `#bot-admin`).
- Si un lien ne marche pas (fichier non partagé, pas une vidéo, plus de 500 Mo), le bot écrit « ⚠️ lien invalide » dans `#bot-admin` et remet le message dans le stock : corrige ou supprime ce message, sinon le VA suivant tombera sur la même erreur. Pour une vidéo d’un dossier Drive, elle est simplement mise de côté et le bot passe à la suivante.

**Commandes admin** (tape-les dans n'importe quel salon) :
- **`/stock`** → combien de vidéos il y a dans le stock
- **`/bilan`** → le bilan des VA en direct
- **`/test-shortio`** → teste l’API Short.io (domaines, liste des liens, toutes les méthodes de statistiques) et montre la réponse brute de chaque appel, visible par toi seule. La clé n’est jamais affichée.
  Si Short.io refuse les statistiques détaillées (offre Free), le bot utilise le **total simple de clics par lien** (`link_clicks`) : le daily stat et la paie l’indiquent par « ⚠️ Total NON filtré » (robots et pays non payés inclus, radar désactivé).
- **`/reparer-liens`** → vérifie le lien Short.io de chaque VA sur le domaine `SHORTIO_DOMAIN`. Si un lien n’y existe plus (supprimé, ou créé sur un autre compte/domaine), le bot en crée un nouveau, l’enregistre et prévient le VA dans son salon privé. Il teste aussi les statistiques de chaque lien et affiche le résultat (visible par toi seule).

**Donner l'accès à un nouveau VA** : clic droit sur son pseudo → *Rôles* → coche **VA**.

---

## 🔗 Facultatif : liens de suivi Short.io

Si tu as un compte Short.io, ajoute ces 3 lignes dans ton fichier `.env` :

```
SHORTIO_API_KEY=ta_cle_secrete       (Short.io → Integrations & API → Create API key, type "secret")
SHORTIO_DOMAIN=ton-domaine.short.gy  (ton domaine Short.io)
LIEN_DESTINATION=https://t.me/...    (où le lien doit mener)
```

Chaque VA reçoit alors **son propre lien**, créé à sa première vidéo puis toujours le même (**un seul par VA**, quel que soit le marché), nommé « Prénom », pour voir ses clics dans Short.io. La liste est gardée dans `donnees/liens-va.json` (ne le supprime pas, sinon de nouveaux liens seraient créés). Si un VA avait plusieurs liens (anciennement un par marché), le bot garde le plus ancien, retire les autres (notés dans `donnees/liens-va-retires.json`) et te les signale dans `#bot-admin` pour que tu les supprimes de Short.io.

Pour que les liens portent le nom de la modèle, ajoute aussi dans `.env` :
```
NOM_MODELE=Maeva Johnson
```
Les nouveaux liens ressembleront alors à `ton-domaine.s.gy/maeva-johnson-k3x9` (le petit code à la fin est différent pour chaque VA). Le nom du VA n’apparaît pas dans le lien, seulement dans le titre visible dans Short.io : « Maeva Johnson — Hélène ». Les liens déjà créés ne changent pas (ils sont peut-être déjà en bio).

**Domaine au nom de la modèle** : tu peux aussi ajouter un domaine gratuit comme `maevajohnson.s.gy` dans Short.io (*Domaines* → *Ajouter un domaine*), puis mettre `SHORTIO_DOMAIN=maevajohnson.s.gy` dans `.env`. Le bot voit que le domaine porte déjà le nom de la modèle et garde la fin du lien courte : `maevajohnson.s.gy/k3x9`.


### 🔗 Salon « lien tracking »
Crée un salon (par ex. `#lien-tracking`) visible par les VA, va dedans et tape **`/installer-tracking`** (le marché demandé n’a plus d’importance, mets par ex. **FR**). Un bouton **« Reçois mon lien tracking »** apparaît. Chaque VA qui clique reçoit **son lien personnel** (visible par lui seul) : c’est le même que celui livré avec ses vidéos, le même pour tous les marchés, et il ne change jamais. Un seul bouton suffit.


### 🎬 Rappels de posts dans le salon de chaque VA
Dans le salon privé de chaque VA (catégorie **Accueil**), le bot le mentionne à **16h, 19h et 22h** pour qu’il poste un réel, puis **1 heure après** (17h, 20h, 23h) lui demande d’envoyer le lien du post. Seuls les salons dont le membre a le rôle **VA** reçoivent ces messages (pas les arrivants pas encore acceptés). Réglages facultatifs dans `.env` :
```
HEURES_POSTS=16:00,19:00,22:00     (vide = aucun rappel)
DELAI_DEMANDE_LIEN=60              (minutes ; 0 = ne pas demander le lien)
RESEAU_POSTS=Instagram
```
Ces rappels sont **supprimés automatiquement 24 h après** leur envoi (vérification toutes les heures, à la minute 5), pour garder les salons propres. Les liens envoyés par les VA, eux, restent.

Quand un VA envoie un **lien** dans son salon, le bot met un ✅ sur son message et le note. Dans `#bot-admin`, le bilan du soir (et `/bilan`) montre combien de liens chaque VA a envoyés (ex. 2/3) et **qui n’a rien envoyé** ; le bilan complet de la veille arrive à 00:05. La liste est gardée dans `donnees/posts.json`.

### 📊 Daily stat dans `#daily-stat`
Ajoute dans `.env` l’identifiant du salon `#daily-stat` (clic droit sur le salon → *Copier l’identifiant*) :
```
STATS_CHANNEL_ID=identifiant_du_salon_daily-stat
```
Chaque soir à **23:30**, le bot y poste le bilan de **la journée en cours** (clics de 00:00 à 23:30), un bloc par VA : clics humains, clics éligibles (clics humains venant des pays payés), clics non éligibles, **montant** (clics éligibles × prix par clic), pays éligibles, et le total depuis la création. Les VA sont classés du plus gros montant au plus petit. Les clics de bots ne sont jamais comptés comme éligibles. La commande **`/stats`** (admins) affiche ce bilan à tout moment (aujourd’hui ou hier), visible par toi seule.

**Stat de la semaine** : chaque **lundi à 09:00** (`HEURE_STAT_SEMAINE`), le bot poste dans `#bot-admin` la stat de la semaine passée (lundi → dimanche) de chaque VA, avec le TOTAL GLOBAL. Il sépare les VA **à payer** (au moins **100 clics éligibles** sur la semaine, réglable avec `SEUIL_PAIEMENT`) et ceux **pas payés** (avec le nombre de clics qui leur manque) ; le « Total à payer » ne compte que les VA à payer. La commande **`/stats-va`** (admins) affiche à tout moment le total d’un VA (option `va`) ou de tous : cette semaine, semaine passée, il y a 2 semaines, aujourd’hui, hier, ce mois-ci, mois dernier ou depuis la création.

Réglages facultatifs dans `.env` (valeurs par défaut ci-dessous) :
```
HEURE_DAILY_STAT=23:30            (heure du daily stat de la journée dans #daily-stat)
HEURE_STAT_SEMAINE=09:00          (le lundi : stat de la semaine passée dans #bot-admin)
HEURE_STATS=00:05                 (bilan des posts de la veille et contrôle du parrainage)
PAYS_ELIGIBLES=US,CA,GB,FR,CH     (codes pays à 2 lettres, séparés par des virgules)
PRIX_PAR_CLIC=0.04                (250 clics = 10 $)
```

### 📊 Salon « consulter mes clics »
Dans ton salon `#consulter-mes-clics` (visible par les VA), tape **`/installer-clics`**. Un message apparaît avec 5 boutons : **Aujourd’hui**, **Hier**, **Cycle actuel** (lundi → aujourd’hui), **Dernier cycle payé** (lundi → dimanche de la semaine précédente) et **Actualiser**. Chaque VA qui clique voit **ses propres** chiffres (clics humains, éligibles, montant, pays — **pas les abonnés Telegram**, réservés aux admins), tous marchés confondus, dans une réponse visible par lui seul, avec un bouton 🔄 pour la mettre à jour.

### 📲 Abonnés amenés par chaque VA dans le canal Telegram (facultatif)
Chaque VA reçoit un **lien d’invitation Telegram personnel** : son lien Short.io (qui ne change pas) mène dessus, et le bot compte les personnes qui rejoignent le canal par ce lien. Les abonnés sont **visibles par les admins seulement** : ils ne sont pas dans `#daily-stat` ni dans « Consulter mes clics ». Chaque nuit (à l’heure du daily stat), le bot envoie dans `#bot-admin` la liste des abonnés de la veille par VA, et **`/stats`** (réservé aux admins) les affiche aussi. Rien n’est payé dessus.
1. Sur Telegram, ouvre **@BotFather** → `/newbot` → choisis un nom et un identifiant (finissant par `bot`). Il te donne un **token** : ne le donne à personne.
2. Dans `.env`, ajoute : `TELEGRAM_BOT_TOKEN=le_token`, puis relance `demarrer.bat`.
3. Dans ton canal Telegram : *Administrateurs* → *Ajouter un administrateur* → cherche ton bot → laisse au moins **« Inviter des utilisateurs via un lien »** (« Ajouter des abonnés ») → *Enregistrer*.
4. Le bot écrit dans `#bot-admin` qu’il a trouvé le canal, puis redirige les liens des VA vers leur invitation personnelle.

À savoir : le comptage commence à la mise en place ; seuls les abonnés passés par le lien d’un VA sont comptés ; une même personne n’est comptée qu’une fois ; si le PC est éteint, Telegram garde les arrivées 24 h. La liste est gardée dans `donnees/abonnes.json` (ne le supprime pas).

---

## 👯 Plusieurs modèles (Modèle 2, Modèle 3…)

Chaque modèle a **son salon de stock de vidéos**, **ses boutons** « Je veux poster » et « Reçois mon lien
tracking », et **son canal Telegram**. Chaque VA a **un lien Short.io par modèle** : son lien du modèle 2
mène à son invitation personnelle dans le canal Telegram du modèle 2 (ses abonnés y sont comptés).
Le modèle 1 reste réglé comme avant (`NOM_MODELE`, `STOCK_CHANNEL_ID`, `TELEGRAM_CANAL_ID`, `LIEN_DESTINATION`).

**1. Variables Railway** (le modèle 2 existe dès que `MODELE2_STOCK_CHANNEL_ID` est rempli) :

```
MODELE2_NOM=Prénom Nom                (nom de la modèle 2 : titre des liens dans Short.io, stats)
MODELE2_STOCK_CHANNEL_ID=...          (identifiant du salon où tu postes les vidéos du modèle 2)
MODELE2_TELEGRAM_CANAL_ID=-100...     (identifiant du canal Telegram du modèle 2)
MODELE2_SHORTIO_DOMAIN=...            (facultatif : domaine Short.io à son nom ; vide = celui du modèle 1)
MODELE2_LIEN_DESTINATION=https://...  (facultatif : destination si pas de canal Telegram)
MODELE2_GDRIVE_DOSSIER=...            (facultatif : dossier Google Drive de ses vidéos)
```

Pour l’identifiant du canal Telegram : ajoute le **même bot Telegram** comme **administrateur** du canal
du modèle 2 (avec « Inviter des utilisateurs via un lien »). Le bot écrit alors dans `#bot-admin` la
ligne exacte à coller dans Railway (`MODELE2_TELEGRAM_CANAL_ID=-100…`).

Domaine Short.io : avec le domaine du modèle 1 (ex. `maevajohnson.s.gy`), les liens du modèle 2 portent
ce nom-là. Pour des liens au nom du modèle 2, ajoute un domaine dans Short.io et mets-le dans
`MODELE2_SHORTIO_DOMAIN` (même clé `SHORTIO_API_KEY`).

**2. Boutons** : dans le salon de posting du modèle 2, tape `/installer-posting` (marche **US**, modele **2**). Si tu oublies l’option *modele*, le bot la déduit du salon : un nom qui contient « modele2 », ou la catégorie « MODELE US 2 », donne le modèle 2 ; sinon c’est le modèle 1. Fais de même
et dans son salon de liens `/installer-tracking` (marche **US**, modele **2**). Les anciens boutons du
modèle 1 continuent de marcher sans rien changer.

**3. Stats** : `#daily-stat` et `/stats` affichent un bloc par lien, avec le nom du modèle
(« Stacy — Prénom Nom »). Dans `/stats-va` et le rapport du lundi, chaque VA a **un seul bloc** : une
ligne par modèle, puis le **total des modèles**. Le minimum de paiement (`SEUIL_PAIEMENT`, 100 clics
éligibles) se calcule sur ce **total, tous modèles additionnés** (60 clics modèle 1 + 50 clics modèle 2
= 110 → payé). Le radar des faux clics ne lit que le domaine du modèle 1.

## 🎭 Rôle VA au clic sur « Je suis prêt, créer mon salon »
Quand quelqu’un clique sur **« Je suis prêt, créer mon salon »** dans `#commence-ici`, il reçoit **le rôle VA** en même temps que son salon privé (même s’il avait déjà son salon). Rejoindre le serveur seul ne donne pas le rôle.

**Mise en place (une seule fois)** : *Paramètres du serveur → Rôles* → rôle du bot → active **Gérer les rôles** → *Enregistrer*. Puis, dans la liste des rôles, **glisse le rôle du bot au-dessus du rôle VA** (un bot ne peut donner que les rôles placés sous le sien). En cas de souci, le bot te prévient dans `#bot-admin`.
## 🕶️ Écrire au nom de « Owner » (`/owner`)
Pour écrire sans que ton nom ni ta photo n’apparaissent : tape **`/owner`** dans le salon voulu, remplis **message** (et/ou joins un **fichier**), puis Entrée. Le message apparaît au nom de **Owner**, avec le logo du serveur. Personne ne voit que c’est toi qui as tapé la commande (la confirmation n’est visible que par toi).
- Pour aller à la ligne, écris `\n` dans ton message (ex. `Bonjour !\nVoici la suite`).
- Mise en place (une seule fois) : *Paramètres du serveur → Rôles* → rôle du bot → active **Gérer les webhooks**.
- Le message porte la petite étiquette **APP** (comme les messages du bot). Si tu écris normalement, sans `/owner`, ton nom et ta photo apparaissent comme d’habitude.
- Changer le nom ou la photo : variables `OWNER_NOM` (ex. `Direction`) et `OWNER_AVATAR` (lien direct vers une image `.png`/`.jpg`). Vide = logo du serveur.

## 📡 Radar des faux clics
Le bot vérifie chaque clic sur le lien d’un VA et **ne paie que les vrais** (0,04 $ par vrai clic éligible).

**Ce que Short.io donne, clic par clic** : date, lien, IP, pays, ville, système (Android, iPhone, Windows…), navigateur, provenance (le site d’où vient le clic) et « humain ou robot ». **Ce qu’il ne donne pas** : le détail de l’appareil (le « user agent »), donc le bot ne peut pas savoir si le clic vient de l’appli Instagram elle-même ; il se fie à la provenance. Pour les visiteurs européens, Short.io cache la fin de l’IP : leur réseau n’est pas vérifié (les autres règles s’appliquent). Avec l’offre gratuite : 1000 clics par demande (le bot lit page par page) et pas de filtre côté Short.io (le bot trie lui-même).

**Le réseau de chaque IP** (Orange, Free, M247, OVH, AWS…) vient du service gratuit **Team Cymru**.

**Un clic est faux si :**
- 🖥️ **VPN / serveur** : il vient d’un hébergeur ou d’un VPN (M247, OVH, AWS, Google Cloud, DigitalOcean, NordVPN… et les robots de Facebook déguisés en humains) ;
- 🔁 **clic répété** : même IP, même appareil, même ville, sur le même lien, moins de 24 h après un clic compté ;
- 💻 **ordinateur** : un VA a au moins 3 clics d’ordinateur **et** plus de 20 % de ses clics viennent d’un ordinateur (les fans Instagram sont sur téléphone) ;
- 🌐 **provenance** : le clic ne vient pas d’Instagram, Facebook ou Threads (Google, un autre site, ou lien ouvert directement) ;
- 🌍 **pays non éligible** (ceux de `PAYS_ELIGIBLES`).

Les **robots** (aperçus de lien créés par Facebook, Instagram…) ne comptent jamais comme des visites et ne sont jamais payés.

**Paie** : les faux clics sont retirés partout (`/stats`, `#daily-stat`, « Consulter mes clics », seuil du parrainage). Le VA voit seulement « 🛡️ Clics non retenus (contrôle qualité) », sans le détail. Si le radar ne répond pas, les clics sont comptés comme avant et tu es prévenue dans `#bot-admin`.

**Catégories des VA** (selon leur % de faux clics) : 🔴 **Suspect** dès 30 % · 🟠 **À surveiller** dès 10 % · ⚪ **À suivre** (des faux clics, mais moins de 10 visites : trop tôt pour juger) · 🟢 **Propre**.

**`/radar`** (admins, visible par toi seule) : en haut le total des visites, vrais et faux clics, et le nombre de VA par catégorie ; puis chaque VA avec ✅ vrais · ❌ faux (%) · 💰 à payer, et une ligne ↳ qui explique (ex. « 14 via VPN/serveur (M247, Suisse) »). Boutons **Aujourd’hui / 7 jours / 30 jours**.

**Rapport automatique** chaque **dimanche à 21h30** dans `#bot-admin` (7 derniers jours).

**Réglages** (variables, voir `.env.example`) : `RADAR_SEUIL_SUSPECT`, `RADAR_SEUIL_SURVEILLER`, `RADAR_MIN_VISITES`, `RADAR_MAX_ORDINATEUR`, `RADAR_PROVENANCE_VIDE` (`vrai` pour payer les liens ouverts directement), `RADAR_RESEAUX_SUSPECTS`, `RADAR_HEURE`. Sur Railway : onglet **Variables** du service, puis le bot redémarre tout seul.

**Avertir les VA suspects (désactivé par défaut)** : mets `RADAR_AVERTIR_VA=oui`. Avec le rapport du dimanche, chaque VA 🔴 reçoit alors un message privé poli (au plus un par semaine) ; tu vois dans `#bot-admin` à qui il a été envoyé.

Les données du radar (réseaux déjà identifiés, rapports, avertissements) sont dans le dossier de données (`/data` sur Railway) et incluses dans `/sauvegarde` et `/restaurer`.

## 🤝 Parrainage
Un VA ramène un nouveau VA : il devient son **parrain** et touche une **prime unique de 10 $** quand son filleul a fait **500 clics éligibles** depuis son arrivée (payée en plus par l’agence, le filleul ne perd rien). Le seuil de 500 clics protège contre les faux comptes.

**Mise en place (une seule fois)**
1. Donne au bot la permission **« Gérer le serveur »** : *Paramètres du serveur → Rôles →* rôle du bot → active **Gérer le serveur** → *Enregistrer*. Sans elle, le bot ne peut pas savoir par quel lien une personne arrive.
2. Crée un salon `#parrainage` visible par les VA, va dedans et tape **`/installer-parrainage`** : le message « PARRAINAGE » apparaît avec 4 boutons (réponses visibles uniquement par le VA qui clique).

**Les 4 boutons**
- 🔗 **Mon lien de parrainage** : le VA reçoit **son lien d’invitation personnel** au serveur (toujours le même). Ceux qui rejoignent avec ce lien deviennent automatiquement ses filleuls, et tu es prévenue dans `#bot-admin` (avec ⚠️ si le compte Discord est tout récent : peut-être un 2e compte du parrain).
- 🤝 **Choisir mon parrain** : pour un VA arrivé **sans** lien. Il choisit son parrain dans une liste, **une seule fois, définitivement** (impossible de se choisir soi-même, de choisir quelqu’un qui n’est pas VA, ou son propre filleul). Tu es prévenue dans `#bot-admin`.
- 👥 **Mes filleuls** : pour chaque filleul, ses liens tracking, ses clics éligibles (aujourd’hui et depuis le début) et sa progression vers 500 clics.
- 💰 **Réclamer mon bonus** : quand un filleul a atteint 500 clics éligibles, le parrain clique ici. Le bot vérifie, note la réclamation et te prévient dans `#bot-admin` (avec la mention du rôle admin) : « 💰 Hélène réclame $10.00 de bonus de parrainage ». Une prime ne peut être réclamée qu’une fois.

**Pour toi (admins)**
- Quand un filleul atteint 500 clics éligibles, le bot l’annonce dans `#bot-admin` (🎉), même si le parrain n’a pas encore réclamé.
- **`/parrainages`** : tous les parrains, leurs filleuls, les primes gagnées et réclamées (cycle actuel ou dernier cycle payé).
- **`/parrain filleul:@Léa parrain:@Hélène`** : corriger un parrain. Sans `parrain`, le parrain est retiré (le VA pourra alors en choisir un autre).
- Un filleul n’a qu’un seul parrain : s’il quitte le serveur et revient par un autre lien, rien ne change.
- Pour changer le montant de la prime ou le seuil : `PARRAINAGE_PRIME` et `PARRAINAGE_SEUIL` dans `.env` (puis redémarre le bot et retape `/installer-parrainage`). La liste est gardée dans `donnees/parrainage.json` (ne le supprime pas).

## 📁 Facultatif : un dossier Google Drive permanent (sans passer par Discord)

Le plus simple est de coller le lien du dossier dans `#videos-stock` (voir plus haut). Tu peux aussi le régler une fois pour toutes dans `.env` : ses vidéos sont alors distribuées après celles de `#videos-stock`. Comme les autres, ses vidéos restent disponibles après l'envoi. Les vidéos illisibles sont mises de côté dans `donnees/drive-distribuees.json`.

1. Partage le dossier à **« Tous les utilisateurs disposant du lien »**.
2. *(Facultatif, plus fiable si le dossier contient beaucoup de vidéos)* Crée une clé API gratuite : **https://console.cloud.google.com** → crée un projet → *API et services* → *Bibliothèque* → **Google Drive API** → *Activer* → *Identifiants* → *Créer des identifiants* → **Clé API** (restreins-la à « Google Drive API »).
3. Dans `.env` :
```
GOOGLE_API_KEY=ta_cle   (peut rester vide)
GDRIVE_DOSSIER=https://drive.google.com/drive/folders/...
```
Au démarrage, le bot affiche `📁 Google Drive : N vidéo(s) du dossier à distribuer`. Avec une clé API, tu peux proposer une légende : écris-la dans la **description** de la vidéo sur Drive (clic droit → Informations sur le fichier → Détails).

---

## 🆘 Problèmes fréquents

| Problème | Solution |
|---|---|
| Le bot reste hors ligne | Regarde la fenêtre noire du bot. « Variables manquantes » → une variable est vide. « TokenInvalid » → refais *Reset Token* et recolle-le. |
| « Used disallowed intents » dans les logs | Tu as oublié d'activer les 2 interrupteurs de l'étape 2.3. |
| Les commandes `/` n'apparaissent pas | Attends 1 min, puis redémarre Discord (Ctrl+R). Vérifie que `GUILD_ID` est bien l'identifiant du serveur. |
| « Plus de vidéo disponible » | Ajoute des vidéos dans `#videos-stock`. |
| Je ne veux plus qu'une vidéo soit donnée | Supprime son message dans `#videos-stock`. |
| Le bilan semble remis à zéro | Le compteur du jour repart à zéro si le bot redémarre (PC redémarré, fenêtre fermée). |
| Pas de rappel ni de bilan certains jours | Ton PC était éteint ou en veille à l’heure prévue : le bot ne rattrape pas les messages manqués. |
| Le bot répond en double (2 rappels…) | Le bot tourne deux fois : ferme la fenêtre noire du bot sur le PC (ou arrête-le sur Railway). |
| Sur Railway, un VA reçoit un nouveau lien ou des vidéos déjà eues | Le service n’a pas de Volume : ajoute-le (section « Railway »), puis `/restaurer` ta dernière sauvegarde. |

---

## Pour plus tard (améliorations possibles)
- Un stock de vidéos séparé par marché (FR, US…)
- Une commande `/fermer` pour archiver un salon d'accueil
