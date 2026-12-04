# Dépôt de fichiers par QR code — annexe (v0.5.0)

Repris du site du siège (même formulaire, mêmes contrôles, même gestion), mais avec **le backend,
la base Neon et le bucket Backblaze `EMANANNEXE` de l'annexe uniquement**. Rien n'est envoyé au
siège ; le projet du siège n'a pas été modifié.

## Pour le client — `annexe.emanprod.com/depot`
- Un seul lien permanent (et son QR code). L'ancien format `/d/CODE` mène au même formulaire.
- **Envoi rapide** (fichiers + message facultatif) ou **Personnaliser ma commande** (catégorie et
  options, toutes facultatives). Nom et WhatsApp facultatifs, aucun compte.
- Fichiers envoyés dès leur choix, avec progression, retrait et nouvel essai ; plusieurs fichiers.
- Récapitulatif « Vérifiez avant d'envoyer », puis la référence `AX-2026-00012` à donner au comptoir.
- Rien n'est confirmé si un fichier échoue ; renvoyer la demande ne crée pas de doublon.

## Pour l'équipe — espace des membres
- **Commandes QR** : liste, compteur des nouvelles, nombre de fichiers, « ouverte par … ».
- **Fiche** : demande du client (jamais modifiable), caractéristiques complétées par l'équipe
  (historisées), commentaires internes (non modifiables), fichiers (aperçu, impression d'un fichier
  ou d'une sélection, téléchargement par lien temporaire de 5 minutes, chaque ouverture journalisée).
- **Statuts** : Reçue → Prise en charge → En traitement → Traitée → Clôturée, avec **En attente
  (précisions du client)** et Annulée (motif + code Google Authenticator).
- **Dépôt par QR code** (droit « Gérer le dépôt par QR code ») : QR code PNG/SVG, affiche PDF
  (A4, A5, carré, personnalisé), copie et partage du lien, ouverture et fermeture, limites
  (1 à 20 fichiers, 1 à 25 Mo), conservation (1 à 90 jours), catégories et options.

## Droits (rôles de départ)
| Action | Admin | Responsable | Agent | Opérateur |
|---|---|---|---|---|
| Voir les commandes QR et ouvrir les fichiers | ✔ | ✔ | ✔ | ✔ |
| Caractéristiques, commentaires, statuts | ✔ | ✔ | ✔ | — |
| Clôturer | ✔ | ✔ | — | — |
| Annuler (code 2FA) | ✔ | — | — | — |
| Réglages du dépôt et affiche | ✔ | ✔ | — | — |

## Sécurité
- Envoi **direct** du navigateur vers `EMANANNEXE` par une adresse signée par le serveur
  (5 min, ce fichier, ce type, cette taille). Aucune clé dans le navigateur ; bucket privé.
- Contrôles serveur : extension, type annoncé, taille, nombre, vraie signature du contenu,
  inspection complète (PDF avec JavaScript, programme caché, archive piégée…). Fichier refusé =
  effacé du bucket (toutes versions) et noté au journal.
- Anti-abus : champ piège, délai minimal, 12 envois/heure, 40/jour et 120 fichiers/heure par
  connexion, 1 500 envois/jour au total.
- La référence ne donne accès à rien ; un fichier non soumis n'est visible de personne.

## Conservation
Tâche quotidienne (Vercel Cron, 3 h 17) : fichiers des commandes **clôturées ou annulées** effacés
du bucket (toutes versions) après le délai choisi (7 jours par défaut). Jamais une commande en
cours. La commande et son historique sont gardés. Panne du stockage : nouvel essai au passage
suivant. Envois abandonnés : effacés après 24 h.

## Mise en route
1. **Neon** (projet de l'annexe) : exécuter `db/install-neon.sql` (migration 003, additive, sûre à relancer).
2. **Vercel** (projet de l'annexe) : les variables `B2_*` déjà prévues, avec `B2_BUCKET=EMANANNEXE`
   (`B2_ENDPOINT`, `B2_REGION`, `B2_SIGNER_KEY_ID`, `B2_SIGNER_KEY`, `B2_MANAGER_KEY_ID`,
   `B2_MANAGER_KEY`). Deux clés limitées à `EMANANNEXE` : signature (readFiles, writeFiles) et
   gestion (listFiles, readFiles, deleteFiles). `CRON_SECRET` est déjà obligatoire.
3. **CORS du bucket** (OBLIGATOIRE : sans elle, le navigateur bloque l'envoi et le client voit
   « Le fichier n’a pas pu être transmis au stockage »). Les choix proposés dans le site de
   Backblaze (« Share everything… ») ne servent qu'aux téléchargements : l'envoi (`s3_put`)
   demande une règle personnalisée, posée avec l'outil en ligne de commande de Backblaze :
   ```
   pip install b2
   b2 account authorize            # avec la clé principale du compte (ou une clé ayant writeBuckets)
   b2 bucket update EMANANNEXE --cors-rules '[{"corsRuleName":"annexe-envoi","allowedOrigins":["https://annexe.emanprod.com"],"allowedOperations":["s3_put","s3_get","s3_head"],"allowedHeaders":["*"],"exposeHeaders":["x-amz-version-id"],"maxAgeSeconds":3600}]'
   ```
   Les deux clés du site (signature, gestion) n'ont pas le droit de modifier le bucket : c'est voulu.
   Dans Backblaze, l'onglet CORS du bucket affiche ensuite « custom rules ».
4. En local avec le `.env` de l'annexe : `npm run b2:check` (vrai bucket : privé, CORS, envoi signé,
   taille imposée, version, lien temporaire, séparation des clés, suppression de toutes les versions).

## Test d’envoi
Espace des membres → **Dépôt par QR code** → **Tester l’envoi** : un petit fichier part de VOTRE
navigateur vers le bucket, exactement comme pour un client, puis il est effacé.
- « Envoi réussi » : tout fonctionne.
- « Le navigateur n’a pas pu joindre le stockage » : règle CORS absente ou incorrecte (étape 3).
- « Le stockage a refusé la signature (403) » : clé « signature » sans droit d'écriture sur
  `EMANANNEXE`, ou heure du serveur décalée. En dernier recours : variable `B2_SIGN_CONTENT_LENGTH=0`.

Chaque échec d'envoi chez un client est aussi noté au journal (« Envoi d’un client échoué », sans
donnée personnelle) et signalé en haut de la page Dépôt par QR code.
