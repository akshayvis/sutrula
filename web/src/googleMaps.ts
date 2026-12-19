import { importLibrary, setOptions } from '@googlemaps/js-api-loader';

const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY?.trim();
export const mapsConfigured = Boolean(apiKey);
export const mapId = import.meta.env.VITE_GOOGLE_MAPS_MAP_ID?.trim() || 'DEMO_MAP_ID';

if (apiKey) {
  setOptions({ key: apiKey, v: 'weekly' });
}

export function loadPlaces() {
  if (!mapsConfigured) return Promise.reject(new Error('Google Maps configuration is missing'));
  return importLibrary('places');
}

export async function loadMapLibraries() {
  if (!mapsConfigured) throw new Error('Google Maps configuration is missing');
  const [maps, marker, places, core] = await Promise.all([
    importLibrary('maps'), importLibrary('marker'), loadPlaces(), importLibrary('core'),
  ]);
  return { maps, marker, places, core };
}
