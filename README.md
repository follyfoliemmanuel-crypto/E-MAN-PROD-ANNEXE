# E-MAN PROD ANNEXE

Application indépendante de l'annexe d'Agbavi (Yésuvito), prévue à `https://annexe.emanprod.com` :
accueil public et dépôt de fichiers sans compte, commandes classiques et par QR code, espace des
membres, conservation automatique des fichiers, API de gestion pour le siège.

Elle ne partage **rien** avec le site du siège : dépôt GitHub, projet Vercel, base Neon, compte
Backblaze, comptes et secrets sont distincts. Le seul lien prévu est l'API `/api/v1/siege/*`
(requêtes signées, phase 8). E-MAN CLOUD CORE n'intervient pas.

Conception complète : [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## État d'avancement

| Phase | Contenu | État |
|---|---|---|
| 1 | Initialisation : projet, configuration validée, schéma de base, socle serveur sécurisé, santé | **faite** |
| 1 bis | Site public : accueil avec bannières, Services, Dépôt par QR code (QR réel), Nous trouver ; page de dépôt annoncée « bientôt » | **faite (v0.2.0)** |
| 2 | Authentification et membres (connexion, 2FA, invitations, rôles, journal) | à faire |
| 3 | Stockage Backblaze (envoi direct, vérification, téléchargement) | à faire |
| 4 | Espace public (accueil, formulaire, anti-abus, référence) | à faire |
| 5 | Commandes classiques et QR, présence partagée | à faire |
| 6 | QR codes (génération, affiches, désactivation) | à faire |
| 7 | Conservation et suppression automatique | à faire |
| 8 | API de gestion pour le siège | à faire |
| 9 | Validation finale, mise en production | à faire |

## Contenu à compléter avant ou après la mise en ligne

- `src/content/annexe.js` : horaires (`hours`) et repère (`landmark`). Tant qu'ils valent `null`,
  rien ne s'affiche à leur place (aucun texte « à compléter » visible en ligne).
- `src/content/banners.js` et `public/images/` : bannières de l'accueil (1920 × 640 conseillé).
- `depotOpen` reste à `false` jusqu'à la mise en service du dépôt (phases 3 à 5) : la page
  `/depot` l'annonce et renvoie vers WhatsApp, sans faux formulaire.

## Mise en place (à faire par E-MAN PROD, rien n'est créé automatiquement)

1. **Dépôt GitHub** : créer un dépôt privé `eman-prod-annexe` et y pousser ce dossier.
2. **Base Neon** : créer un **nouveau projet** (pas celui du siège), région la plus proche
   (Europe). Copier la chaîne de connexion.
3. **Vercel** : créer un **nouveau projet** relié au dépôt (framework : Vite). Plan : voir
   « Coûts » dans la conception (le plan gratuit est réservé à un usage non commercial).
4. **Variables** (Vercel > Settings > Environment Variables), d'après `.env.example` :
   `DATABASE_URL`, `SITE_URL`, `ENCRYPTION_KEY`, `IP_HASH_SALT`, `CRON_SECRET`.
   Secrets : 32 caractères aléatoires au moins, tous différents, par exemple
   `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`.
   Les variables Backblaze et siège restent vides pour l'instant.
5. **Schéma** : en local avec la chaîne Neon dans `.env`, `npm run db:migrate`.
6. **Vérification** : `npm run config:check`, puis `GET /api/v1/health` doit répondre `ok`.
   Avec `Authorization: Bearer <CRON_SECRET>`, la réponse détaille la configuration (sans valeurs).

Aucun DNS n'est à modifier à ce stade : l'adresse `*.vercel.app` suffit jusqu'à la phase 9.

## Commandes

```
npm run dev            site + API en local (Vite)
npm run db:migrate     applique les migrations en attente (une transaction par migration)
npm run db:status      migrations appliquées / en attente / modifiées après coup
npm run config:check   vérifie les variables sans afficher leur valeur
npm test               tests (TEST_DATABASE_URL = base de test VIDE et dédiée, jamais une base réelle)
```

## Règles du dépôt

- Une migration appliquée n'est jamais modifiée : on en écrit une nouvelle (le script le détecte).
- Migrations additives ; tout retrait passe par un script de retour arrière dans `db/rollback/`.
- Aucun secret dans le dépôt ni dans le code du navigateur (`src/`) ; jamais de variable `VITE_` secrète.
- Avant une migration en production : créer une branche Neon (copie instantanée de la base).

## Liaison avec le siège (v0.3.0)

`POST /api/v1/siege` est la seule entrée du siège. Chaque appel doit être signé avec la clé Ed25519
du siège (vérification de la signature, horodatage ± 5 min, nonce à usage unique, empreinte du
contenu), sinon il est refusé et noté au journal. Les actions du siège sont journalisées au nom
« Siège — Prénom Nom », jamais comme celles d'un membre.

Variables (projet Vercel de l'annexe) :
- `SIEGE_KEY_ID` : identifiant de la clé, le même qu'au siège ;
- `SIEGE_PUBLIC_KEY` : clé PUBLIQUE affichée par `npm run annexe:keys` au siège (jamais la privée :
  elle est refusée) ;
- `SIEGE_SCOPES` (facultatif) : lecture seule par défaut (`status:read,orders:read,members:read,audit:read`) ;
  ajouter `members:write` pour autoriser le siège à activer / désactiver un membre.

Opérations : `status`, `orders.list`, `order.get`, `members.list`, `audit.list`, `member.set_status`.
Aucune adresse de fichier ni aucun secret n'est renvoyé au siège.

## Espace des membres (v0.4.0)

Adresse : **https://annexe.emanprod.com/connexion** (lien « Espace membres » en haut à droite de
chaque page). Aucune inscription publique : chaque compte part d'une invitation.

**Premier administrateur** (une seule fois) :
1. Neon, projet de l'annexe → SQL Editor : exécuter `db/install-neon.sql` (sûr à relancer).
2. Ouvrir `db/premier-administrateur.sql`, remplacer l'e-mail et le nom, l'exécuter : le lien
   d'invitation s'affiche. (Ou, depuis un ordinateur avec le `.env` de production :
   `npm run membre:inviter -- adresse@exemple.com "Prénom Nom"`.)
3. Ouvrir le lien : choisir le mot de passe, puis scanner le QR code avec Google Authenticator
   (obligatoire pour les administrateurs et responsables). Noter les codes de secours.
4. Ensuite, inviter l'équipe depuis **Membres** : le lien d'invitation s'affiche, à envoyer à la
   personne (WhatsApp, SMS). Les liens de nouveau mot de passe se créent au même endroit.

Pages : tableau de bord, commandes (comptoir, en ligne, siège), commandes QR, détail avec
« ouverte par … » et statuts (reçue → prise en charge → en traitement → traitée → clôturée),
QR codes (création, impression, désactivation), bannières de l'accueil, membres, journal,
mon compte (mot de passe, Google Authenticator).

Sécurité : mots de passe scrypt, cookie de session HttpOnly/Secure/SameSite=Strict, blocage
15 min après 5 essais, droits relus en base à chaque appel, code 2FA récent (10 min) pour les
actions sensibles (annuler une commande, gérer les membres), journal non modifiable.

Pas encore en service : le **dépôt de fichiers en ligne** (il faut d'abord le bucket Backblaze de
l'annexe et ses clés). Les commandes QR apparaîtront dès son ouverture.

## Dépôt de fichiers par QR code (v0.5.0)
Voir `docs/DEPOT-QR-CODE.md`. Formulaire public : `/depot` ; affiche : `/depot/affiche` ;
gestion : espace des membres → Commandes QR et Dépôt par QR code. Stockage : bucket `EMANANNEXE`.
