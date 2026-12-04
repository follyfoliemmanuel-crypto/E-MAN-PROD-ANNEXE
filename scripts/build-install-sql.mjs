// Génère db/install-neon.sql : toutes les migrations en un seul fichier à coller dans l'éditeur
// SQL de Neon (projet de l'ANNEXE).   npm run db:sql
// Sûr à relancer : une migration déjà appliquée (registre schema_migrations, le même que
// « npm run db:migrate ») est sautée ; tout est dans une seule transaction. Rien n'est supprimé.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { listMigrations } from './lib/migrate.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const migrations = listMigrations(root + 'db/migrations');
let out = `-- E-MAN PROD ANNEXE — installation / mise à jour de la base (généré par npm run db:sql).
-- À exécuter dans l'éditeur SQL de Neon, projet de l'ANNEXE (jamais celui du siège).
-- Sûr à relancer : les migrations déjà appliquées sont sautées. Aucune donnée n'est supprimée.
begin;
create table if not exists schema_migrations (
  version text primary key,
  name text not null,
  checksum text not null,
  applied_at timestamptz not null default now()
);
`;
for (const m of migrations) {
  const tag = `$m${m.version}$`;
  if (m.sql.includes(tag)) throw new Error(`${m.file} contient ${tag}`);
  out += `
-- Migration ${m.file}
do $do$
declare applied text;
begin
  select checksum into applied from schema_migrations where version = '${m.version}';
  if applied is null then
    execute ${tag}
${m.sql}
${tag};
    insert into schema_migrations (version, name, checksum) values ('${m.version}', '${m.name}', '${m.checksum}');
    raise notice 'Migration ${m.file} appliquée.';
  elsif applied <> '${m.checksum}' then
    raise exception 'La migration ${m.file} a été modifiée après application : arrêt, rien n’est changé.';
  else
    raise notice 'Migration ${m.file} déjà appliquée.';
  end if;
end $do$;
`;
}
out += `
commit;
select version, name, applied_at from schema_migrations order by version;
`;
writeFileSync(root + 'db/install-neon.sql', out);
console.log(`✔ db/install-neon.sql écrit : ${migrations.length} migrations.`);
