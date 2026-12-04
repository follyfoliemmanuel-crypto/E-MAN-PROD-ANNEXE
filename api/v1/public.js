// /api/v1/public — données publiques du site (aucune connexion).
//   GET ?banners=1   bannières actives de l'accueil, dans l'ordre choisi par l'équipe
import { handler, send } from '../_lib/http.js';
import { query } from '../_lib/db.js';

export default handler({
  async GET(req, res) {
    const banners = await query('select id, image, alt, tag, title, text, cta, href from banners where active order by position, created_at');
    send(res, 200, { banners }, { 'Cache-Control': 'public, max-age=60, s-maxage=60' });
  },
});
