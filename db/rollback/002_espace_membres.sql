-- Retour arrière de 002 : retire les bannières gérées en ligne (l'accueil revient aux bannières
-- du code) et les défis de connexion. Les membres, sessions et commandes ne sont pas touchés.
begin;
drop table if exists login_challenges;
drop table if exists banners;
delete from role_permissions where permission_key = 'content.manage';
delete from member_permissions where permission_key = 'content.manage';
delete from permissions where key = 'content.manage';
delete from schema_migrations where version = '002';
commit;
