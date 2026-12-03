# Conception d'E-MAN PROD ANNEXE (validée le 3 décembre 2026)

Résumé de la conception présentée en phase 1. Les décisions marquées **(par défaut)** ont été
prises en l'absence de réponse et restent révisables.

## Décisions

- **Stockage** : l'annexe gère directement son propre compte Backblaze B2 (bucket privé
  `EMANANNEXE`) **(par défaut)**. E-MAN CLOUD CORE n'est utilisé ni pour le stockage de l'annexe,
  ni pour la liaison avec le siège.
- **Côté siège** : l'annexe expose l'API `/api/v1/siege/*`. La section du dashboard du siège qui
  l'utilisera est une mission séparée, à autoriser **(par défaut)**.
- **Hébergement** : Vercel (plan Pro pour un usage commercial) ; aucun abonnement souscrit sans
  accord **(par défaut)**. Neon (projet dédié). Aucun serveur permanent.
- **Conservation** : 30 jours après clôture ou annulation, puis 7 jours de grâce restaurable avant
  purge définitive de **toutes les versions** B2 **(par défaut, réglable)**.
- **Pile** : même pile que le site du siège (React + Vite, fonctions Vercel, Zod, Neon), pour
  réutiliser ses modules éprouvés (dépôt anti-abus, QR code et affiches, impression, présence,
  2FA, limites de fréquence).

## Vue d'ensemble

```
Visiteurs ──(/api/v1/public)──► ANNEXE (Vercel) ──SQL──► Neon (projet annexe)
QR codes  ──(/d/{code})──────►     │  │
Membres   ──(/api/v1/app, cookie + 2FA)─┘  └──S3 (clés serveur)──► Backblaze B2 (compte annexe)
Siège     ──(/api/v1/siege, Ed25519 + scopes)──►  ✗ aucun accès base ni stockage
Navigateur ──(URL pré-signée PUT/GET, 2 à 5 min, un objet)──► Backblaze B2
```

## Statuts d'une commande

`recue` → `prise_en_charge` → `en_traitement` → `traitee` → `cloturee` (ou `annulee`).
« Consultée » n'est pas un statut : elle se déduit des ouvertures (`first_opened_at`,
`last_opened_*`, table `order_presence`, heartbeat 20 s, expiration 90 s). Ouvrir ne traite jamais.

## Rôles de départ (permissions indépendantes, modifiables)

| Rôle | 2FA | Permissions |
|---|---|---|
| Administrateur annexe | obligatoire | toutes |
| Responsable | obligatoire | commandes (lecture, ouverture, traitement, clôture), fichiers, QR codes, déposants, prolongation, journal |
| Agent | conseillée | commandes (lecture, ouverture, traitement), fichiers, déposants |
| Opérateur | conseillée | commandes (lecture, ouverture), fichiers |

Annulation, suppression de commande, réglages de conservation et gestion des membres : administrateur
(cochables individuellement). Permissions « sensibles » : code 2FA récent exigé.

## Suppression des fichiers (Backblaze garde les versions)

1. La tâche planifiée trouve les fichiers expirés (commande clôturée ou annulée, non bloquée, non prolongée).
2. Une entrée unique par fichier dans `deletion_queue` (idempotence), traitée par lots réservés (`claimed_until`).
3. **Masquage** (restaurable) ; début du délai de grâce.
4. Fin du délai : suppression de **chaque version** par son identifiant, puis contrôle par la liste
   des versions (aucune ne doit rester) ; statut `purge`.
5. Métadonnées, commande et historique conservés ; la commande affiche « fichiers expirés ».

Aucune règle de cycle de vie qui masque des fichiers. Filet de sécurité facultatif : suppression des
fichiers **déjà masqués** après le délai de grâce + 7 jours.

## Base de données

Voir `db/migrations/001_schema.sql` : membres, rôles, permissions, sessions, invitations,
réinitialisations, déposants, QR codes, sessions de dépôt, commandes, historique des statuts
(ajout seul), présence, fichiers, paramètres et prolongations de conservation, file de
suppression, exécutions des tâches, clés du siège et nonces, journal d'audit (ajout seul), limites
de fréquence. Les contraintes d'intégrité sont vérifiées par `tests/schema.test.mjs`.
