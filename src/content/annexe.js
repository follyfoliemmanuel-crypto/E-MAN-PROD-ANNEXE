// Informations publiques de l'annexe. Une valeur à null n'est simplement pas affichée :
// aucun texte « à compléter » n'apparaît sur le site en ligne.
export const ANNEXE = {
  name: 'Annexe d’Agbavi',
  address: 'Agbavi, Yésuvito, Lomé',
  landmark: null,          // ex. « En face de … » : à renseigner
  hours: null,             // ex. « Lundi à samedi, 8 h – 19 h » : à renseigner
  whatsapp: '+228 91 38 84 05',
  whatsappLink: 'https://wa.me/22891388405',
  mapsLink: 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent('Agbavi Yésuvito Lomé Togo'),
  siege: { name: 'Nouveau Marché de Baguida', site: 'https://emanprod.com' },
  depotUrl: 'https://annexe.emanprod.com/depot',
  // Le dépôt en ligne ouvre quand le serveur de réception (stockage, commandes) est en service.
  depotOpen: false,
};
