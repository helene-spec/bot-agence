# 🤖 Guide d'installation du bot de l'agence (pour débutante)

Ce guide te prend par la main, étape par étape. Compte **environ 1 heure** la première fois. Tu n'as **pas besoin de savoir coder** : tu vas seulement copier-coller des choses.

## Ce que fait le bot

| Fonction | Comment ça marche |
|---|---|
| 👋 **Accueil** | Un nouvel arrivant clique sur « Je commence » → un salon privé est créé pour lui, visible uniquement par lui et les admins. |
| 🎬 **Distribution des vidéos** | Tu déposes tes vidéos (fichier ou lien) dans un salon caché `videos-stock`. Un VA clique sur « Je veux poster » → il reçoit la vidéo suivante (jamais la même que quelqu'un d'autre). Le bot coche ✅ la vidéo distribuée. |
| 🧼 **Nettoyage des vidéos** | Avant l'envoi, le bot efface les métadonnées (date, appareil, GPS…), rend chaque copie unique (variations invisibles) et l'envoie en pièce jointe (moins de 10 Mo). |
| 🔗 **Liens Short.io** (facultatif) | Chaque vidéo distribuée est livrée avec un lien de suivi unique, au nom du VA. |
| ⏰ **Rappel quotidien** | Chaque jour à l'heure choisie, le bot mentionne @VA pour rappeler de publier. |
| 📊 **Bilan quotidien** | Chaque soir, dans `bot-admin` : combien de vidéos chaque VA a prises, et **qui n'a rien pris**. |
| ⚠️ **Alerte stock** | Le bot te prévient quand il reste peu de vidéos. |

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

## Étape 3 — Mettre le code sur GitHub (10 min)

Railway (l'hébergeur) récupère le code depuis GitHub.

1. Crée un compte gratuit sur **https://github.com**.
2. En haut à droite **+** → **New repository**.
   - Nom : `bot-agence`
   - Coche **Private** (important)
   - **Create repository**
3. Clique sur le lien **« uploading an existing file »**.
4. Glisse-dépose les fichiers du dossier que je t'ai donné : `index.js`, `package.json`, `README.md`, `.gitignore`.
   ⚠️ **Ne mets jamais ton token dans un fichier sur GitHub.**
5. Clique sur **Commit changes**.

---

## Étape 4 — Héberger le bot 24h/24 sur Railway (10 min)

Ton ordinateur n'a pas besoin de rester allumé : le bot tourne sur les serveurs de Railway (environ 5 $/mois après la période d'essai).

1. Va sur **https://railway.com** → **Login** → **Login with GitHub**.
2. **New Project** → **Deploy from GitHub repo** → choisis `bot-agence` (autorise l'accès si demandé).
3. Clique sur le bloc du projet → onglet **Variables** → **Raw Editor**, et colle ceci en remplaçant par tes valeurs :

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

4. **Update Variables**. Railway redémarre le bot tout seul.
5. Onglet **Deployments** → **View Logs**. Tu dois voir :
   ```
   ✅ Bot connecté en tant que Bot Agence#1234
   ✅ Commandes installées
   ```
   🎉 Ton bot est en ligne (pastille verte dans Discord) !

> 🕐 **Fuseau horaire** : `Europe/Paris` pour l'heure française, `America/New_York` pour la côte Est des États-Unis, `America/Los_Angeles` pour la côte Ouest.

---

## Étape 5 — Installer les boutons dans Discord (2 min)

1. Va dans `#commence-ici` et tape : **`/installer-accueil`** → Entrée
2. Va dans `#posting-fr` et tape : **`/installer-posting`** puis dans *marche* écris **FR** → Entrée

Les messages avec boutons apparaissent. Tu peux faire pareil dans un salon `posting-us` avec le marché **US**, etc.

---

## Utilisation au quotidien

**Ajouter des vidéos** : dans `#videos-stock`, envoie **une vidéo par message** : soit le fichier, soit un **lien** (Google Drive, Dropbox ou lien direct). Tu peux écrire une légende dans le même message, sur une autre ligne : le VA la recevra comme « légende proposée » (sans le lien).
- Google Drive : le fichier doit être partagé à « Tous les utilisateurs disposant du lien ».
- Si un lien ne marche pas (fichier non partagé, pas une vidéo, plus de 500 Mo), le bot écrit « ⚠️ lien invalide » dans `#bot-admin` et remet le message dans le stock : corrige ou supprime ce message, sinon le VA suivant tombera sur la même erreur.

**Commandes admin** (tape-les dans n'importe quel salon) :
- **`/stock`** → combien de vidéos restent
- **`/bilan`** → le bilan des VA en direct

**Donner l'accès à un nouveau VA** : clic droit sur son pseudo → *Rôles* → coche **VA**.

---

## 🔗 Facultatif : liens de suivi Short.io

Si tu as un compte Short.io, ajoute ces 3 variables dans Railway :

```
SHORTIO_API_KEY=ta_cle_secrete       (Short.io → Integrations & API → Create API key, type "secret")
SHORTIO_DOMAIN=ton-domaine.short.gy  (ton domaine Short.io)
LIEN_DESTINATION=https://t.me/...    (où le lien doit mener)
```

Chaque VA reçoit alors un lien unique par vidéo, nommé « Prénom — FR — date », pour voir ses clics dans Short.io.

---

## 🆘 Problèmes fréquents

| Problème | Solution |
|---|---|
| Le bot reste hors ligne | Regarde les logs Railway. « Variables manquantes » → une variable est vide. « TokenInvalid » → refais *Reset Token* et recolle-le. |
| « Used disallowed intents » dans les logs | Tu as oublié d'activer les 2 interrupteurs de l'étape 2.3. |
| Les commandes `/` n'apparaissent pas | Attends 1 min, puis redémarre Discord (Ctrl+R). Vérifie que `GUILD_ID` est bien l'identifiant du serveur. |
| « Plus de vidéo disponible » | Ajoute des vidéos dans `#videos-stock`. |
| Une vidéo a été cochée ✅ par erreur | Retire la réaction ✅ du bot (clic sur la réaction) : elle redevient disponible. |
| Le bilan semble remis à zéro | Le compteur du jour repart à zéro si le bot redémarre (mise à jour, panne). |

---

## Pour plus tard (améliorations possibles)
- Statistiques de clics Short.io automatiques dans `#daily-stat`
- Un stock de vidéos séparé par marché (FR, US…)
- Une commande `/fermer` pour archiver un salon d'accueil
