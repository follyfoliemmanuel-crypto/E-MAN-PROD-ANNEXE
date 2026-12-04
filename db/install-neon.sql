-- E-MAN PROD ANNEXE — installation / mise à jour de la base (généré par npm run db:sql).
-- À exécuter dans l'éditeur SQL de Neon, projet de l'ANNEXE (jamais celui du siège).
-- Sûr à relancer : les migrations déjà appliquées sont sautées. Aucune donnée n'est supprimée.
begin;
create table if not exists schema_migrations (
  version text primary key,
  name text not null,
  checksum text not null,
  applied_at timestamptz not null default now()
);

-- Migration 001_schema.sql
do $do$
declare applied text;
begin
  select checksum into applied from schema_migrations where version = '001';
  if applied is null then
    execute $m001$
-- 001 — Schéma initial d'E-MAN PROD ANNEXE.
-- Base PROPRE à l'annexe (projet Neon dédié) : aucune table, aucune donnée du siège.
-- Les fichiers eux-mêmes sont dans Backblaze B2 ; ici, seulement leurs métadonnées.

-- ===================================================================================
-- Rôles et permissions (les permissions sont indépendantes du nom des rôles)
-- ===================================================================================
create table permissions (
  key text primary key check (key ~ '^[a-z]+\.[a-z_]+$'),
  label text not null,
  category text not null,
  sensitive boolean not null default false   -- code 2FA récent exigé pour l'utiliser
);

create table roles (
  id uuid primary key default gen_random_uuid(),
  key text not null unique check (key ~ '^[a-z_]{3,30}$'),
  name text not null check (char_length(name) between 2 and 60),
  description text,
  mfa_required boolean not null default false,
  is_system boolean not null default false,  -- rôle de départ : renommable, pas supprimable
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table role_permissions (
  role_id uuid not null references roles(id) on delete cascade,
  permission_key text not null references permissions(key) on delete cascade,
  primary key (role_id, permission_key)
);

-- ===================================================================================
-- Membres (aucune inscription publique : invitation par un administrateur ou par le siège)
-- ===================================================================================
create table members (
  id uuid primary key default gen_random_uuid(),
  email text not null check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(email) <= 254),
  full_name text not null check (char_length(full_name) between 2 and 120),
  phone text check (phone is null or phone ~ '^\+?[0-9 ().-]{6,25}$'),
  role_id uuid not null references roles(id) on delete restrict,
  status text not null default 'invite' check (status in ('invite', 'actif', 'desactive', 'supprime')),
  password_hash text,
  mfa_secret_enc text,
  mfa_enabled_at timestamptz,
  mfa_recovery_hashes text[] not null default '{}',
  failed_logins int not null default 0 check (failed_logins >= 0),
  locked_until timestamptz,
  last_login_at timestamptz,
  created_by_kind text not null default 'membre' check (created_by_kind in ('membre', 'siege', 'systeme')),
  created_by_member uuid references members(id) on delete set null,
  created_by_label text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  disabled_at timestamptz,
  deleted_at timestamptz,
  check ((status = 'supprime') = (deleted_at is not null)),
  check (status <> 'actif' or password_hash is not null)
);
create unique index members_email_key on members (email) where status <> 'supprime';
create index members_role_idx on members (role_id);

-- Permission ajoutée à un membre en plus de celles de son rôle.
create table member_permissions (
  member_id uuid not null references members(id) on delete cascade,
  permission_key text not null references permissions(key) on delete cascade,
  granted_at timestamptz not null default now(),
  primary key (member_id, permission_key)
);

create table sessions (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique check (char_length(token_hash) = 64),
  member_id uuid not null references members(id) on delete cascade,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null,           -- limite absolue
  idle_minutes int not null default 720 check (idle_minutes between 5 and 10080),
  mfa_at timestamptz,                        -- dernier code 2FA saisi (actions sensibles)
  ip_hash text,
  user_agent text check (user_agent is null or char_length(user_agent) <= 300),
  revoked_at timestamptz,
  revoked_reason text
);
create index sessions_member_idx on sessions (member_id) where revoked_at is null;

create table invitations (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references members(id) on delete cascade,
  token_hash text not null unique check (char_length(token_hash) = 64),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create table password_resets (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references members(id) on delete cascade,
  token_hash text not null unique check (char_length(token_hash) = 64),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

-- ===================================================================================
-- Déposants, QR codes, sessions de dépôt
-- ===================================================================================
create table depositors (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (char_length(full_name) between 2 and 120),
  phone text check (phone is null or phone ~ '^\+?[0-9 ().-]{6,25}$'),
  email text check (email is null or (email = lower(email) and char_length(email) <= 254)),
  created_at timestamptz not null default now()
);
create index depositors_name_idx on depositors (lower(full_name));

-- Un QR code n'est jamais supprimé (les commandes gardent leur origine) : il est désactivé.
create table qr_codes (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-HJ-NP-Z2-9]{6}$'),   -- sans 0, O, 1, I
  label text not null check (char_length(label) between 2 and 80),
  active boolean not null default true,
  created_by uuid references members(id) on delete set null,
  created_at timestamptz not null default now(),
  deactivated_at timestamptz,
  deactivated_by_label text,
  deposits_count int not null default 0 check (deposits_count >= 0),
  check (active = (deactivated_at is null))
);

create table deposit_sessions (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique check (char_length(token_hash) = 64),
  ip_hash text,
  qr_code_id uuid references qr_codes(id) on delete restrict,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  submitted_at timestamptz,
  order_id uuid
);
create index deposit_sessions_created_idx on deposit_sessions (created_at);

-- ===================================================================================
-- Commandes
-- ===================================================================================
create sequence order_reference_seq;

create table orders (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique
    default ('AX-' || to_char(now() at time zone 'Africa/Lome', 'YYYY') || '-' || lpad(nextval('order_reference_seq')::text, 5, '0'))
    check (reference ~ '^AX-[0-9]{4}-[0-9]{5,}$'),
  kind text not null check (kind in ('classique', 'qr')),
  channel text not null check (channel in ('site', 'comptoir', 'siege', 'qr')),
  qr_code_id uuid references qr_codes(id) on delete restrict,
  depositor_id uuid references depositors(id) on delete set null,
  title text not null check (char_length(title) between 2 and 160),
  message text check (message is null or char_length(message) <= 4000),
  status text not null default 'recue'
    check (status in ('recue', 'prise_en_charge', 'en_traitement', 'traitee', 'cloturee', 'annulee')),
  assigned_to uuid references members(id) on delete set null,
  -- Consultation : dérivée des ouvertures, jamais un statut.
  first_opened_at timestamptz,
  last_opened_at timestamptz,
  last_opened_by uuid references members(id) on delete set null,
  received_at timestamptz not null default now(),
  closed_at timestamptz,
  cancelled_at timestamptz,
  -- Conservation des fichiers : le compte à rebours ne part qu'à la clôture ou à l'annulation.
  retention_until timestamptz,
  retention_hold boolean not null default false,
  retention_hold_reason text,
  files_state text not null default 'disponibles' check (files_state in ('disponibles', 'partiels', 'expires')),
  deleted_at timestamptz,                    -- suppression d'une commande : logique, historique gardé
  deleted_by_label text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((kind = 'qr') = (channel = 'qr')),
  check ((kind = 'qr') = (qr_code_id is not null)),
  check (retention_until is null or status in ('cloturee', 'annulee')),
  check (not retention_hold or retention_hold_reason is not null)
);
create index orders_kind_received_idx on orders (kind, received_at desc) where deleted_at is null;
create index orders_status_idx on orders (status) where deleted_at is null;
create index orders_retention_idx on orders (retention_until) where retention_until is not null;
alter table deposit_sessions add constraint deposit_sessions_order_fk foreign key (order_id) references orders(id) on delete set null;

-- Historique des statuts : ajout seulement (voir le déclencheur plus bas).
create table order_status_history (
  id bigint generated always as identity primary key,
  order_id uuid not null references orders(id) on delete restrict,
  from_status text,
  to_status text not null,
  actor_kind text not null check (actor_kind in ('membre', 'siege', 'systeme', 'visiteur')),
  actor_id uuid,
  actor_label text,
  note text check (note is null or char_length(note) <= 1000),
  at timestamptz not null default now()
);
create index order_status_history_order_idx on order_status_history (order_id, at);

-- Présence : une ligne par membre et par onglet ; sans signal depuis 90 s, elle ne compte plus.
create table order_presence (
  order_id uuid not null references orders(id) on delete cascade,
  member_id uuid not null references members(id) on delete cascade,
  tab_id text not null check (tab_id ~ '^[A-Za-z0-9_-]{8,40}$'),
  opened_at timestamptz not null default now(),
  seen_at timestamptz not null default now(),
  primary key (order_id, member_id, tab_id)
);
create index order_presence_seen_idx on order_presence (seen_at);

-- ===================================================================================
-- Fichiers (métadonnées ; l'objet physique est dans Backblaze B2)
-- ===================================================================================
create table files (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references orders(id) on delete restrict,
  deposit_session_id uuid references deposit_sessions(id) on delete set null,
  object_key text not null unique check (object_key ~ '^depots/[0-9]{4}/[0-9]{2}/[0-9a-f-]{36}$'),
  version_id text,                            -- version B2 enregistrée à la validation
  original_name text not null check (char_length(original_name) between 1 and 200),
  mime_type text not null check (char_length(mime_type) <= 120),
  size_bytes bigint not null check (size_bytes > 0),
  sha256 text check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  upload_state text not null default 'en_attente' check (upload_state in ('en_attente', 'valide', 'rejete')),
  uploaded_at timestamptz not null default now(),
  validated_at timestamptz,
  updated_at timestamptz not null default now(),
  expires_at timestamptz,
  retention_state text not null default 'actif'
    check (retention_state in ('actif', 'en_conservation', 'expiration_proche', 'prolonge', 'bloque', 'expire')),
  deletion_state text not null default 'aucune'
    check (deletion_state in ('aucune', 'en_file', 'masque', 'purge', 'echec')),
  deleted_at timestamptz,
  check ((upload_state = 'valide') = (validated_at is not null)),
  check (deletion_state <> 'purge' or deleted_at is not null)
);
create index files_order_idx on files (order_id);
create index files_expires_idx on files (expires_at) where deletion_state = 'aucune' and expires_at is not null;
create index files_pending_idx on files (uploaded_at) where upload_state = 'en_attente';

-- ===================================================================================
-- Conservation et suppression
-- ===================================================================================
create table retention_settings (
  id int primary key default 1 check (id = 1),           -- une seule ligne
  default_days int not null default 30 check (default_days between 1 and 365),
  qr_days int check (qr_days is null or qr_days between 1 and 365),
  classique_days int check (classique_days is null or classique_days between 1 and 365),
  grace_days int not null default 7 check (grace_days between 1 and 90),
  notice_days int not null default 7 check (notice_days between 1 and 60),
  abandoned_hours int not null default 24 check (abandoned_hours between 1 and 168),
  updated_at timestamptz not null default now(),
  updated_by_label text
);
insert into retention_settings (id) values (1);

create table retention_extensions (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders(id) on delete restrict,
  previous_until timestamptz,
  new_until timestamptz not null,
  reason text not null check (char_length(reason) between 3 and 500),
  actor_kind text not null check (actor_kind in ('membre', 'siege')),
  actor_id uuid,
  actor_label text not null,
  at timestamptz not null default now()
);

-- File de suppression : une seule entrée par fichier (idempotence), traitée par lots repris.
create table deletion_queue (
  id uuid primary key default gen_random_uuid(),
  file_id uuid not null unique references files(id) on delete restrict,
  stage text not null default 'en_attente' check (stage in ('en_attente', 'masque', 'purge', 'echec', 'annule')),
  attempts int not null default 0 check (attempts >= 0),
  next_try_at timestamptz not null default now(),
  claimed_until timestamptz,
  hidden_at timestamptz,
  purge_after timestamptz,
  purged_at timestamptz,
  versions_removed int,
  last_error text check (last_error is null or char_length(last_error) <= 500),
  created_at timestamptz not null default now()
);
create index deletion_queue_due_idx on deletion_queue (next_try_at) where stage in ('en_attente', 'masque');

create table job_runs (
  id uuid primary key default gen_random_uuid(),
  job text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  ok boolean,
  result jsonb not null default '{}'
);

-- ===================================================================================
-- Liaison avec le siège (serveur à serveur)
-- ===================================================================================
create table siege_keys (
  id uuid primary key default gen_random_uuid(),
  key_id text not null unique check (key_id ~ '^[a-z0-9-]{3,40}$'),
  public_key text not null,                  -- clé PUBLIQUE Ed25519 : rien de secret en base
  scopes text[] not null default '{}',
  label text not null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);
create table siege_nonces (
  nonce text primary key check (char_length(nonce) between 16 and 64),
  seen_at timestamptz not null default now()
);
create index siege_nonces_seen_idx on siege_nonces (seen_at);

-- ===================================================================================
-- Journal d'audit et anti-abus
-- ===================================================================================
create table audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_kind text not null check (actor_kind in ('membre', 'siege', 'systeme', 'visiteur')),
  actor_id uuid,
  actor_label text,
  app text not null default 'annexe' check (app in ('annexe', 'siege')),
  action text not null check (action ~ '^[a-z_]+\.[a-z_.]+$'),
  entity_type text,
  entity_id text,
  result text not null default 'ok' check (result in ('ok', 'refuse', 'echec')),
  ip_hash text,
  request_id text,
  data jsonb not null default '{}'
);
create index audit_log_at_idx on audit_log (at desc);
create index audit_log_entity_idx on audit_log (entity_type, entity_id, at desc);
create index audit_log_actor_idx on audit_log (actor_kind, actor_id, at desc);

create table rate_events (
  bucket text not null check (char_length(bucket) <= 120),
  created_at timestamptz not null default now()
);
create index rate_events_idx on rate_events (bucket, created_at);

-- Journal et historique des statuts : ajout seulement. Une modification ou un effacement
-- par l'application est refusé par la base elle-même.
create function refuse_change() returns trigger language plpgsql as $$
begin
  raise exception 'Table en ajout seulement : % ne peut pas être modifiée ni effacée.', tg_table_name;
end $$;
create trigger audit_log_append_only before update or delete on audit_log for each row execute function refuse_change();
create trigger order_status_history_append_only before update or delete on order_status_history for each row execute function refuse_change();

-- Mise à jour automatique de updated_at.
create function touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
create trigger members_touch before update on members for each row execute function touch_updated_at();
create trigger roles_touch before update on roles for each row execute function touch_updated_at();
create trigger orders_touch before update on orders for each row execute function touch_updated_at();
create trigger files_touch before update on files for each row execute function touch_updated_at();

-- ===================================================================================
-- Permissions et rôles de départ (modifiables ensuite par l'administrateur annexe)
-- ===================================================================================
insert into permissions (key, label, category, sensitive) values
  ('orders.read',       'Consulter les commandes',                              'Commandes', false),
  ('orders.open',       'Ouvrir une commande (visible des autres membres)',     'Commandes', false),
  ('orders.process',    'Prendre en charge et traiter les commandes',           'Commandes', false),
  ('orders.close',      'Clôturer les commandes',                               'Commandes', false),
  ('orders.cancel',     'Annuler une commande',                                 'Commandes', true),
  ('orders.delete',     'Supprimer une commande (historique conservé)',         'Commandes', true),
  ('files.download',    'Télécharger et imprimer les fichiers',                 'Fichiers', false),
  ('qr.manage',         'Créer, imprimer et désactiver les QR codes',           'QR codes', false),
  ('depositors.read',   'Consulter les informations des déposants',             'Déposants', false),
  ('retention.extend',  'Prolonger ou bloquer la conservation d’une commande',  'Conservation', false),
  ('retention.manage',  'Régler les durées de conservation',                    'Conservation', true),
  ('members.manage',    'Gérer les membres, rôles et permissions',              'Administration', true),
  ('audit.read',        'Consulter le journal d’audit',                         'Administration', false);

insert into roles (key, name, description, mfa_required, is_system) values
  ('admin_annexe', 'Administrateur annexe', 'Tous les droits de l’annexe.', true, true),
  ('responsable',  'Responsable',           'Encadre le traitement, clôture, gère les QR codes et la conservation au cas par cas.', true, true),
  ('agent',        'Agent',                 'Reçoit et traite les commandes.', false, true),
  ('operateur',    'Opérateur',             'Consulte les commandes et leurs fichiers (production, impression).', false, true);

insert into role_permissions (role_id, permission_key)
select r.id, p.key from roles r join permissions p on
  r.key = 'admin_annexe'
  or (r.key = 'responsable' and p.key in ('orders.read', 'orders.open', 'orders.process', 'orders.close', 'files.download', 'qr.manage', 'depositors.read', 'retention.extend', 'audit.read'))
  or (r.key = 'agent'       and p.key in ('orders.read', 'orders.open', 'orders.process', 'files.download', 'depositors.read'))
  or (r.key = 'operateur'   and p.key in ('orders.read', 'orders.open', 'files.download'));

$m001$;
    insert into schema_migrations (version, name, checksum) values ('001', 'schema', '62d6b73d8d3c95943c3ae7fe7996f7ba255d4c5a9d28dd5767e9294498a6ca03');
    raise notice 'Migration 001_schema.sql appliquée.';
  elsif applied <> '62d6b73d8d3c95943c3ae7fe7996f7ba255d4c5a9d28dd5767e9294498a6ca03' then
    raise exception 'La migration 001_schema.sql a été modifiée après application : arrêt, rien n’est changé.';
  else
    raise notice 'Migration 001_schema.sql déjà appliquée.';
  end if;
end $do$;

-- Migration 002_espace_membres.sql
do $do$
declare applied text;
begin
  select checksum into applied from schema_migrations where version = '002';
  if applied is null then
    execute $m002$
-- 002 — Espace des membres : bannières de l'accueil gérées en ligne, défi 2FA à la connexion.
-- Migration ADDITIVE uniquement.

insert into permissions (key, label, category, sensitive) values
  ('content.manage', 'Gérer les bannières de l’accueil', 'Site public', false)
on conflict (key) do nothing;
insert into role_permissions (role_id, permission_key)
select id, 'content.manage' from roles where key in ('admin_annexe', 'responsable')
on conflict do nothing;

create table banners (
  id uuid primary key default gen_random_uuid(),
  position int not null default 0,
  active boolean not null default true,
  image text not null check (image ~ '^/images/[a-z0-9-]+\.(jpg|png|webp)$'),
  alt text not null check (char_length(alt) between 3 and 160),
  tag text check (tag is null or char_length(tag) <= 40),
  title text not null check (char_length(title) between 3 and 90),
  text text check (text is null or char_length(text) <= 220),
  cta text check (cta is null or char_length(cta) <= 30),
  href text check (href is null or href ~ '^/[a-z0-9/-]*$'),
  updated_by_label text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index banners_position_idx on banners (position);
create trigger banners_touch before update on banners for each row execute function touch_updated_at();

-- Les trois bannières de départ (celles affichées jusqu'ici) : modifiables dans l'espace des membres.
insert into banners (position, image, alt, tag, title, text, cta, href, updated_by_label) values
  (1, '/images/banniere-bache.jpg', 'Impression d’une bâche à l’atelier E-MAN PROD', 'Grand format', 'Bâches imprimées à l’atelier', 'Couleurs vives et encres de qualité, pour vos événements, boutiques et annonces.', 'Voir les services', '/services', 'Système'),
  (2, '/images/banniere-autocollants.jpg', 'Autocollants imprimés en série', 'Autocollants', 'Étiquettes et autocollants en série', 'Envoyez votre logo ou votre étiquette, l’équipe vous confirme la quantité et le prix.', 'Nous contacter', '/nous-trouver', 'Système'),
  (3, '/images/banniere-decoupe.jpg', 'Découpe d’autocollants à la forme', 'À l’annexe d’Agbavi', 'Tout l’atelier E-MAN PROD, près de chez vous', 'Impression, photocopie, bâches, autocollants et cartes de visite à Yésuvito.', 'Nous trouver', '/nous-trouver', 'Système');

-- Connexion en deux temps (mot de passe, puis code Google Authenticator) : défi de 5 minutes.
create table login_challenges (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique check (char_length(token_hash) = 64),
  member_id uuid not null references members(id) on delete cascade,
  purpose text not null check (purpose in ('code', 'enrolement')),
  attempts int not null default 0 check (attempts >= 0),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index login_challenges_member_idx on login_challenges (member_id);

$m002$;
    insert into schema_migrations (version, name, checksum) values ('002', 'espace_membres', '4a44537596542bb51857cead296fdc6b51b6e39f29764ddbcfde710196795529');
    raise notice 'Migration 002_espace_membres.sql appliquée.';
  elsif applied <> '4a44537596542bb51857cead296fdc6b51b6e39f29764ddbcfde710196795529' then
    raise exception 'La migration 002_espace_membres.sql a été modifiée après application : arrêt, rien n’est changé.';
  else
    raise notice 'Migration 002_espace_membres.sql déjà appliquée.';
  end if;
end $do$;

-- Migration 003_depot.sql
do $do$
declare applied text;
begin
  select checksum into applied from schema_migrations where version = '003';
  if applied is null then
    execute $m003$
-- 003 — Dépôt public de fichiers par QR code (repris du siège), avec la base et le stockage
-- PROPRES à l'annexe. Migration ADDITIVE : contraintes seulement élargies, colonnes et tables
-- ajoutées, aucune ligne supprimée.

-- Un seul lien permanent (/depot), comme au siège : une commande QR n'a plus besoin d'un QR
-- code nommé. Les QR codes déjà enregistrés restent en base (historique des commandes).
-- Nouveau statut : « En attente (précisions du client) ».
do $$
declare c record;
begin
  for c in select conname from pg_constraint
            where conrelid = 'orders'::regclass and contype = 'c'
              and (pg_get_constraintdef(oid) like '%qr_code_id IS NOT NULL%' or pg_get_constraintdef(oid) like '%prise_en_charge%')
  loop
    execute format('alter table orders drop constraint %I', c.conname);
  end loop;
end $$;
alter table orders add constraint orders_qr_code_kind check (kind = 'qr' or qr_code_id is null);
alter table orders add constraint orders_status_values
  check (status in ('recue', 'prise_en_charge', 'en_traitement', 'en_attente_precisions', 'traitee', 'cloturee', 'annulee'));

-- Demande du client telle que reçue (jamais modifiée), caractéristiques complétées par l'équipe.
alter table orders add column if not exists request_details jsonb;
alter table orders add column if not exists work_specs jsonb not null default '{}'::jsonb;
alter table orders add column if not exists files_purged_at timestamptz;
create index if not exists orders_purge_idx on orders (retention_until) where retention_until is not null and files_purged_at is null;

-- Commentaires internes de l'équipe (jamais visibles du client) : ajout seulement.
create table if not exists order_notes (
  id bigint generated always as identity primary key,
  order_id uuid not null references orders(id) on delete restrict,
  member_id uuid references members(id) on delete set null,
  author_label text not null,
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists order_notes_order_idx on order_notes (order_id, created_at);
drop trigger if exists order_notes_append_only on order_notes;
create trigger order_notes_append_only before update or delete on order_notes for each row execute function refuse_change();

-- Réglages du dépôt (une seule ligne) : ouverture, limites, catégories et options du formulaire.
-- Valeurs absentes = réglages par défaut du siège (src/content/depot.js).
create table if not exists depot_settings (
  id int primary key default 1 check (id = 1),
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by_label text
);
insert into depot_settings (id) values (1) on conflict do nothing;
-- Conservation des fichiers d'un dépôt après la fin de la commande : 7 jours, comme au siège.
update retention_settings set qr_days = 7 where id = 1 and qr_days is null;

-- Le droit « QR codes » devient la gestion du dépôt par QR code.
update permissions set label = 'Gérer le dépôt par QR code (affiche, ouverture, limites, catégories)', category = 'Dépôt par QR code' where key = 'qr.manage';

$m003$;
    insert into schema_migrations (version, name, checksum) values ('003', 'depot', '9c41b38d3e33066a4df96e81f2b443289eed201c5ebeae29ecbc0f5331093bff');
    raise notice 'Migration 003_depot.sql appliquée.';
  elsif applied <> '9c41b38d3e33066a4df96e81f2b443289eed201c5ebeae29ecbc0f5331093bff' then
    raise exception 'La migration 003_depot.sql a été modifiée après application : arrêt, rien n’est changé.';
  else
    raise notice 'Migration 003_depot.sql déjà appliquée.';
  end if;
end $do$;

commit;
select version, name, applied_at from schema_migrations order by version;
