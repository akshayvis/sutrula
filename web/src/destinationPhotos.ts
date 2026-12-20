export type DestinationPhoto = {
  url: string;
  author: string;
  source: string;
  license: string;
  licenseUrl: string;
};

const newOrleansPhoto: DestinationPhoto = {
  url: '/destinations/new-orleans.jpg',
  author: 'Luke Harold',
  source: 'https://commons.wikimedia.org/wiki/File:Jackson_Square_towards_Cathedral,_New_Orleans_October_2024.jpg',
  license: 'CC0',
  licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
};

export function destinationPhoto(destination: string): Promise<DestinationPhoto | null> {
  const primary = destination.split(/\s*[·;|]\s*/)[0].trim();
  return Promise.resolve(/^new orleans(?:\s*,|$|\s+la\b)/i.test(primary) ? newOrleansPhoto : null);
}
