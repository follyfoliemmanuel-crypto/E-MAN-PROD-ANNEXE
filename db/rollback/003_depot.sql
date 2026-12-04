-- Retour arrière de 003. REFUSÉ s'il existe déjà des commandes du dépôt (elles perdraient leur
-- demande et leurs commentaires). Les fichiers dans Backblaze ne sont pas touchés.
begin;
do $$ begin
  if exists (select 1 from orders where request_details is not null) or exists (select 1 from order_notes) then
    raise exception 'Des dépôts ou des commentaires existent : retour arrière impossible.';
  end if;
  if exists (select 1 from orders where status = 'en_attente_precisions' or (kind = 'qr' and qr_code_id is null)) then
    raise exception 'Des commandes utilisent le nouveau statut ou le lien /depot : retour arrière impossible.';
  end if;
end $$;
drop table if exists depot_settings;
drop table if exists order_notes;
alter table orders drop column if exists files_purged_at;
alter table orders drop column if exists work_specs;
alter table orders drop column if exists request_details;
alter table orders drop constraint if exists orders_status_values;
alter table orders drop constraint if exists orders_qr_code_kind;
alter table orders add constraint orders_status_check check (status in ('recue', 'prise_en_charge', 'en_traitement', 'traitee', 'cloturee', 'annulee'));
alter table orders add constraint orders_check1 check ((kind = 'qr') = (qr_code_id is not null));
update permissions set label = 'Créer, imprimer et désactiver les QR codes', category = 'QR codes' where key = 'qr.manage';
delete from schema_migrations where version = '003';
commit;
