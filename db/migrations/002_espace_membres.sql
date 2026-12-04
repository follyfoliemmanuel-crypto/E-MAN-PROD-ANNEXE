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
