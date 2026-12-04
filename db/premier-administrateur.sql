-- Crée le PREMIER administrateur de l'annexe et affiche son lien d'invitation (72 h, usage unique).
-- 1. Remplacez l'adresse e-mail et le nom ci-dessous (lignes « e » et « n »).
-- 2. Exécutez dans l'éditeur SQL de Neon, projet de l'ANNEXE, APRÈS install-neon.sql.
-- 3. Ouvrez le lien affiché : choix du mot de passe, puis activation de Google Authenticator.
-- Ne crée rien si l'adresse a déjà un compte. Ne transmettez le lien qu'à la personne concernée.
with params as (
  select lower('prenom.nom@exemple.com') as e,
         'Prénom Nom' as n,
         'https://annexe.emanprod.com' as site
),
tok as (select substr(replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''), 1, 43) as t),
m as (
  insert into members (email, full_name, role_id, created_by_kind, created_by_label)
  select e, n, (select id from roles where key = 'admin_annexe'), 'systeme', 'SQL Neon' from params
  where not exists (select 1 from members where email = (select e from params) and status <> 'supprime')
  returning id
),
i as (
  insert into invitations (member_id, token_hash, expires_at)
  select m.id, encode(sha256(convert_to(tok.t, 'UTF8')), 'hex'), now() + interval '72 hours' from m, tok
  returning member_id
),
a as (
  insert into audit_log (actor_kind, actor_label, action, entity_type, entity_id, data)
  select 'systeme', 'SQL Neon', 'member.invited', 'member', m.id::text, '{"role":"admin_annexe"}'::jsonb from m
  returning id
)
select coalesce(
  (select site || '/invitation/' || t from params, tok where exists (select 1 from i)),
  'RIEN CRÉÉ : un membre utilise déjà cette adresse.'
) as lien_invitation;
