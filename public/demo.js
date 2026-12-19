export const covers = {
  kyoto: '/img/kyoto.webp',
  lisbon: '/img/lisbon.webp',
  olympic: '/img/olympic.webp',
  desert: '/img/joshua-tree.webp'
};

function stop(id, name, address, lat, lon, day, visited = false, note = '', photo) {
  return { id, name, address, lat, lon, day, visited, note, photos: photo ? [{ id: photo, url: covers[photo] }] : [] };
}

export const samples = [
  {
    id: 'kyoto', title: 'Kyoto in autumn', destination: 'Kyoto, Japan', start: '2027-11-12', end: '2027-11-16',
    description: 'Temple mornings, little coffee shops, and an autumn walk through the old city.',
    cover: covers.kyoto, journal: false, stops: [
      stop('kyoto-1', 'Kiyomizu-dera', 'Higashiyama, Kyoto', 34.9949, 135.7850, '2027-11-12'),
      stop('kyoto-2', 'Yasaka Pagoda', 'Higashiyama, Kyoto', 34.9985, 135.7793, '2027-11-12'),
      stop('kyoto-3', 'Fushimi Inari Taisha', 'Fushimi, Kyoto', 34.9671, 135.7727, '2027-11-13'),
      stop('kyoto-4', 'Nishiki Market', 'Nakagyō, Kyoto', 35.0050, 135.7649, '2027-11-13'),
      stop('kyoto-5', 'Arashiyama Bamboo Grove', 'Ukyo, Kyoto', 35.0171, 135.6715, '2027-11-14'),
      stop('kyoto-6', 'Kinkaku-ji', 'Kita, Kyoto', 35.0394, 135.7292, '2027-11-15')
    ]
  },
  {
    id: 'lisbon', title: 'Long weekend in Lisbon', destination: 'Lisbon, Portugal', start: '2026-09-18', end: '2026-09-21',
    description: 'Four days of tiled streets, late dinners, and walks along the Tagus.',
    cover: covers.lisbon, journal: true, stops: [
      stop('lisbon-1', 'Miradouro das Portas do Sol', 'Alfama, Lisbon', 38.7122, -9.1307, '2026-09-18', true, 'We watched the light move across the red roofs and stayed until the ferry lights came on.', 'lisbon'),
      stop('lisbon-2', 'Praça do Comércio', 'Baixa, Lisbon', 38.7078, -9.1367, '2026-09-19', true, 'Coffee and a long walk beside the river.'),
      stop('lisbon-3', 'Belém Tower', 'Belém, Lisbon', 38.6916, -9.2160, '2026-09-20', true, 'The wind coming off the Tagus was stronger than we expected.')
    ]
  },
  {
    id: 'olympic', title: 'Pacific Northwest road trip', destination: 'Washington, United States', start: '2026-08-07', end: '2026-08-13',
    description: 'A week between the rainforest, the coast, and the mountains.',
    cover: covers.olympic, journal: true, stops: [
      stop('olympic-1', 'Ruby Beach', 'Olympic National Park, Washington', 47.7106, -124.4153, '2026-08-08', true, 'The tide was out, so we spent the morning walking between the sea stacks.', 'olympic'),
      stop('olympic-2', 'Hoh Rainforest', 'Olympic National Park, Washington', 47.8609, -123.9344, '2026-08-10', true, 'It rained just enough to make the moss look brighter.'),
      stop('olympic-3', 'Lake Crescent', 'Clallam County, Washington', 48.0595, -123.7961, '2026-08-11', true, 'We sat by the lake with sandwiches and watched the clouds move.')
    ]
  },
  {
    id: 'desert', title: 'A little desert escape', destination: 'Joshua Tree, United States', start: '2027-02-12', end: '2027-02-15',
    description: 'Desert hikes, stargazing, and a long weekend off the clock.',
    cover: covers.desert, journal: false, stops: [
      stop('desert-1', 'Hidden Valley Nature Trail', 'Joshua Tree National Park, California', 34.0120, -116.1685, '2027-02-13'),
      stop('desert-2', 'Keys View', 'Joshua Tree National Park, California', 33.9264, -116.1874, '2027-02-14')
    ]
  }
];
