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
