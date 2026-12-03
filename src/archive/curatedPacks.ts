import type { ArchivePlateResult } from '../types';

export interface CuratedPackMeta {
  id: string;
  label: string;
  description: string;
  /** Default live search query paired with this vibe */
  suggestedQuery: string;
}

export const CURATED_PACKS: CuratedPackMeta[] = [
  {
    id: 'engravings',
    label: 'WOODCUTS & PRINTS',
    description: 'High-contrast intaglio, woodblock, and etching plates',
    suggestedQuery: 'woodcut engraving',
  },
  {
    id: 'diagrams',
    label: 'DIAGRAMS & CELESTIAL',
    description: 'Astronomical charts, scientific diagrams & geometry',
    suggestedQuery: 'astronomy diagram star chart',
  },
  {
    id: 'architecture',
    label: 'ARCHITECTURE',
    description: 'Elevations, ruins, vaults & brutalist structural studies',
    suggestedQuery: 'architectural elevation drawing',
  },
  {
    id: 'botanical',
    label: 'BOTANICAL & ANATOMY',
    description: 'Natural history specimens, flora & anatomical plates',
    suggestedQuery: 'botanical illustration engraving',
  },
];

/**
 * Hand-curated Public Domain / CC0 plates resolved directly from Wikimedia Commons
 * (`upload.wikimedia.org` & `thumb.wikimedia.org` — live-verified HTTP 200 + CORS `*`)
 * so every thumbnail and high-res plate loads cleanly into untainted <canvas> exports.
 */
export const CURATED_PLATES: ArchivePlateResult[] = [
  // WOODCUTS & PRINTS
  {
    id: 'wiki-durer-melencolia',
    title: 'Melencolia I',
    creator: 'Albrecht Dürer',
    date: '1514',
    url: 'https://upload.wikimedia.org/wikipedia/commons/2/2a/Melencolia_I_MET_DP820348.jpg',
    thumbUrl:
      'https://thumb.wikimedia.org/wikipedia/commons/thumb/2/2a/Melencolia_I_MET_DP820348.jpg/500px-Melencolia_I_MET_DP820348.jpg',
    archiveUrl: 'https://commons.wikimedia.org/wiki/File:Melencolia_I_MET_DP820348.jpg',
    provider: 'curated',
    pack: 'engravings',
    license: 'Public Domain (Wikimedia / Met)',
  },
  {
    id: 'wiki-durer-rhinoceros',
    title: 'The Rhinoceros (Woodcut)',
    creator: 'Albrecht Dürer',
    date: '1515',
    url: 'https://upload.wikimedia.org/wikipedia/commons/b/bc/The_Rhinoceros_%28NGA_1964.8.697%29_enhanced.png',
    thumbUrl:
      'https://thumb.wikimedia.org/wikipedia/commons/thumb/b/bc/The_Rhinoceros_%28NGA_1964.8.697%29_enhanced.png/500px-The_Rhinoceros_%28NGA_1964.8.697%29_enhanced.png',
    archiveUrl:
      'https://commons.wikimedia.org/wiki/File:The_Rhinoceros_(NGA_1964.8.697)_enhanced.png',
    provider: 'curated',
    pack: 'engravings',
    license: 'Public Domain (Wikimedia / NGA)',
  },
  {
    id: 'wiki-great-wave',
    title: 'Under the Wave off Kanagawa',
    creator: 'Katsushika Hokusai',
    date: 'c. 1830–33',
    url: 'https://upload.wikimedia.org/wikipedia/commons/0/0d/Great_Wave_off_Kanagawa2.jpg',
    thumbUrl:
      'https://thumb.wikimedia.org/wikipedia/commons/thumb/0/0d/Great_Wave_off_Kanagawa2.jpg/500px-Great_Wave_off_Kanagawa2.jpg',
    archiveUrl: 'https://commons.wikimedia.org/wiki/File:Great_Wave_off_Kanagawa2.jpg',
    provider: 'curated',
    pack: 'engravings',
    license: 'Public Domain (Wikimedia)',
  },

  // DIAGRAMS & CELESTIAL
  {
    id: 'wiki-flammarion',
    title: 'Flammarion Woodcut (Celestial Sphere)',
    creator: 'Camille Flammarion (L’Atmosphère)',
    date: '1888',
    url: 'https://upload.wikimedia.org/wikipedia/commons/8/87/Flammarion.jpg',
    thumbUrl:
      'https://thumb.wikimedia.org/wikipedia/commons/thumb/8/87/Flammarion.jpg/500px-Flammarion.jpg',
    archiveUrl: 'https://commons.wikimedia.org/wiki/File:Flammarion.jpg',
    provider: 'curated',
    pack: 'diagrams',
    license: 'Public Domain (Wikimedia)',
  },
  {
    id: 'wiki-kepler-polyhedra',
    title: 'Mysterium Cosmographicum — Platonic Solids',
    creator: 'Johannes Kepler',
    date: '1596',
    url: 'https://upload.wikimedia.org/wikipedia/commons/1/19/Kepler-solar-system-1.png',
    thumbUrl:
      'https://thumb.wikimedia.org/wikipedia/commons/thumb/1/19/Kepler-solar-system-1.png/500px-Kepler-solar-system-1.png',
    archiveUrl: 'https://commons.wikimedia.org/wiki/File:Kepler-solar-system-1.png',
    provider: 'curated',
    pack: 'diagrams',
    license: 'Public Domain (Wikimedia)',
  },
  {
    id: 'wiki-cellarius-ptolemaic',
    title: 'Harmonia Macrocosmica — Ptolemaic System',
    creator: 'Andreas Cellarius',
    date: '1660',
    url: 'https://upload.wikimedia.org/wikipedia/commons/9/9c/Cellarius_ptolemaic_system.jpg',
    thumbUrl:
      'https://thumb.wikimedia.org/wikipedia/commons/thumb/9/9c/Cellarius_ptolemaic_system.jpg/500px-Cellarius_ptolemaic_system.jpg',
    archiveUrl: 'https://commons.wikimedia.org/wiki/File:Cellarius_ptolemaic_system.jpg',
    provider: 'curated',
    pack: 'diagrams',
    license: 'Public Domain (Wikimedia)',
  },

  // ARCHITECTURE
  {
    id: 'wiki-piranesi-carceri-1',
    title: 'Le Carceri d’Invenzione (Plate I)',
    creator: 'Giovanni Battista Piranesi',
    date: '1750',
    url: 'https://upload.wikimedia.org/wikipedia/commons/3/39/Giovanni_Battista_Piranesi_-_Le_Carceri_d%27Invenzione_-_First_Edition_-_1750_-_01_-_Metropolitan_DP828185.jpg',
    thumbUrl:
      'https://thumb.wikimedia.org/wikipedia/commons/thumb/3/39/Giovanni_Battista_Piranesi_-_Le_Carceri_d%27Invenzione_-_First_Edition_-_1750_-_01_-_Metropolitan_DP828185.jpg/500px-Giovanni_Battista_Piranesi_-_Le_Carceri_d%27Invenzione_-_First_Edition_-_1750_-_01_-_Metropolitan_DP828185.jpg',
    archiveUrl:
      'https://commons.wikimedia.org/wiki/File:Giovanni_Battista_Piranesi_-_Le_Carceri_d%27Invenzione_-_First_Edition_-_1750_-_01_-_Metropolitan_DP828185.jpg',
    provider: 'curated',
    pack: 'architecture',
    license: 'Public Domain (Wikimedia / Met)',
  },
  {
    id: 'wiki-piranesi-sawhorse',
    title: 'Le Carceri d’Invenzione — The Sawhorse',
    creator: 'Giovanni Battista Piranesi',
    date: '1761',
    url: 'https://upload.wikimedia.org/wikipedia/commons/f/fd/Giovanni_Battista_Piranesi_-_Le_Carceri_d%27Invenzione_-_Second_Edition_-_1761_-_12_-_The_Sawhorse.jpg',
    thumbUrl:
      'https://thumb.wikimedia.org/wikipedia/commons/thumb/f/fd/Giovanni_Battista_Piranesi_-_Le_Carceri_d%27Invenzione_-_Second_Edition_-_1761_-_12_-_The_Sawhorse.jpg/500px-Giovanni_Battista_Piranesi_-_Le_Carceri_d%27Invenzione_-_Second_Edition_-_1761_-_12_-_The_Sawhorse.jpg',
    archiveUrl:
      'https://commons.wikimedia.org/wiki/File:Giovanni_Battista_Piranesi_-_Le_Carceri_d%27Invenzione_-_Second_Edition_-_1761_-_12_-_The_Sawhorse.jpg',
    provider: 'curated',
    pack: 'architecture',
    license: 'Public Domain (Wikimedia)',
  },
  {
    id: 'wiki-boullee-cenotaph',
    title: 'Cénotaphe de Newton (Elevation Perspective)',
    creator: 'Étienne-Louis Boullée',
    date: '1784',
    url: 'https://upload.wikimedia.org/wikipedia/commons/d/d8/%C3%89tienne-Louis_Boull%C3%A9e%2C_C%C3%A9notaphe_de_Newton_-_02_-_%C3%89l%C3%A9vation_perspective.jpg',
    thumbUrl:
      'https://thumb.wikimedia.org/wikipedia/commons/thumb/d/d8/%C3%89tienne-Louis_Boull%C3%A9e%2C_C%C3%A9notaphe_de_Newton_-_02_-_%C3%89l%C3%A9vation_perspective.jpg/500px-%C3%89tienne-Louis_Boull%C3%A9e%2C_C%C3%A9notaphe_de_Newton_-_02_-_%C3%89l%C3%A9vation_perspective.jpg',
    archiveUrl:
      'https://commons.wikimedia.org/wiki/File:%C3%89tienne-Louis_Boull%C3%A9e,_C%C3%A9notaphe_de_Newton_-_02_-_%C3%89l%C3%A9vation_perspective.jpg',
    provider: 'curated',
    pack: 'architecture',
    license: 'Public Domain (Wikimedia)',
  },

  // BOTANICAL & ANATOMY
  {
    id: 'wiki-vesalius-skeleton',
    title: 'De Humani Corporis Fabrica — Contemplative Skeleton',
    creator: 'Andreas Vesalius',
    date: '1543',
    url: 'https://upload.wikimedia.org/wikipedia/commons/f/ff/Vesalius_Fabrica_p164.jpg',
    thumbUrl:
      'https://thumb.wikimedia.org/wikipedia/commons/thumb/f/ff/Vesalius_Fabrica_p164.jpg/500px-Vesalius_Fabrica_p164.jpg',
    archiveUrl: 'https://commons.wikimedia.org/wiki/File:Vesalius_Fabrica_p164.jpg',
    provider: 'curated',
    pack: 'botanical',
    license: 'Public Domain (Wikimedia)',
  },
  {
    id: 'wiki-haeckel-filicinae',
    title: 'Kunstformen der Natur — Filicinae (Ferns)',
    creator: 'Ernst Haeckel',
    date: '1904',
    url: 'https://upload.wikimedia.org/wikipedia/commons/4/42/Haeckel_Filicinae.jpg',
    thumbUrl:
      'https://thumb.wikimedia.org/wikipedia/commons/thumb/4/42/Haeckel_Filicinae.jpg/500px-Haeckel_Filicinae.jpg',
    archiveUrl: 'https://commons.wikimedia.org/wiki/File:Haeckel_Filicinae.jpg',
    provider: 'curated',
    pack: 'botanical',
    license: 'Public Domain (Wikimedia)',
  },
  {
    id: 'wiki-haeckel-spumellaria',
    title: 'Kunstformen der Natur — Spumellaria',
    creator: 'Ernst Haeckel',
    date: '1904',
    url: 'https://upload.wikimedia.org/wikipedia/commons/0/0c/Haeckel_Spumellaria.jpg',
    thumbUrl:
      'https://thumb.wikimedia.org/wikipedia/commons/thumb/0/0c/Haeckel_Spumellaria.jpg/500px-Haeckel_Spumellaria.jpg',
    archiveUrl: 'https://commons.wikimedia.org/wiki/File:Haeckel_Spumellaria.jpg',
    provider: 'curated',
    pack: 'botanical',
    license: 'Public Domain (Wikimedia)',
  },
];
