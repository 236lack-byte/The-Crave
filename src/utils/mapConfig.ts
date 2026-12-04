export type MapStylePreset = 'osm' | 'dark' | 'bright' | 'dataviz' | 'streets' | 'hybrid';

export interface MapTileConfig {
  url: string;
  attribution: string;
  isVectorGL: boolean;
  styleJsonUrl?: string;
  sessionMode: string;
  stylePreset: MapStylePreset;
}

export const MAP_STYLE_OPTIONS: { id: MapStylePreset; name: string; description: string }[] = [
  { id: 'osm', name: 'OpenStreetMap (MapTiler)', description: 'Classic OpenStreetMap cartography hosted on MapTiler high-scale servers with API key authorization.' },
  { id: 'dark', name: 'Dark Mode (Apple/WhatsApp)', description: 'Sleek dark vector map with high-contrast roads and glow markers.' },
  { id: 'bright', name: 'Bright & Vibrant', description: 'High contrast roads and crisp light labels.' },
  { id: 'dataviz', name: 'Clean Data Viz', description: 'Minimalist neutral backdrop so pins and routes stand out.' },
  { id: 'streets', name: 'Classic Streets', description: 'Detailed MapTiler street layout.' },
  { id: 'hybrid', name: 'Satellite Hybrid', description: 'High-resolution aerial satellite imagery with street labels.' }
];

export function getMapTileConfig(requestedStyle?: MapStylePreset): MapTileConfig {
  // Default to preferred or requested map style
  const savedStyle = typeof window !== 'undefined' ? (localStorage.getItem('crave_preferred_map_style') as MapStylePreset) : null;
  const style: MapStylePreset = requestedStyle || savedStyle || 'osm';

  const googleKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY;
  const hasValidGoogleKey = googleKey && googleKey !== 'YOUR_GOOGLE_MAPS_API_KEY' && googleKey.trim() !== '';

  if (hasValidGoogleKey) {
    let lyrs = 'm'; // default roadmap
    if (style === 'hybrid') lyrs = 'y'; // hybrid satellite
    else if (style === 'bright' || style === 'streets') lyrs = 'm';
    else if (style === 'dark' || style === 'dataviz') lyrs = 'r'; // altered road rendering

    return {
      url: `https://mt1.google.com/vt/lyrs=${lyrs}&x={x}&y={y}&z={z}&key=${googleKey}`,
      attribution: '&copy; <a href="https://www.google.com/maps" target="_blank">Google Maps</a>',
      isVectorGL: false,
      sessionMode: `Google Maps (${style.toUpperCase()})`,
      stylePreset: style
    };
  }

  const maptilerKey = import.meta.env.VITE_MAPTILER_API_KEY;
  const hasValidKey = maptilerKey && maptilerKey !== 'YOUR_MAPTILER_API_KEY' && maptilerKey.trim() !== '';

  if (hasValidKey) {
    let mapPath = 'openstreetmap';
    if (style === 'osm') mapPath = 'openstreetmap';
    else if (style === 'dark') mapPath = 'streets-v2-dark';
    else if (style === 'bright') mapPath = 'bright-v2';
    else if (style === 'dataviz') mapPath = 'dataviz-dark';
    else if (style === 'streets') mapPath = 'streets-v2';
    else if (style === 'hybrid') mapPath = 'hybrid';

    return {
      url: `https://api.maptiler.com/maps/${mapPath}/{z}/{x}/{y}.png?key=${maptilerKey}`,
      styleJsonUrl: `https://api.maptiler.com/maps/${mapPath}/style.json?key=${maptilerKey}`,
      attribution: '&copy; <a href="https://www.maptiler.com/copyright/" target="_blank">MapTiler</a> &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a>',
      isVectorGL: true,
      sessionMode: `MapTiler (${style.toUpperCase()})`,
      stylePreset: style
    };
  }

  // Fallback options if MapTiler API Key is not set
  if (style === 'dark' || style === 'dataviz') {
    return {
      url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>',
      isVectorGL: false,
      sessionMode: 'Carto Dark Matter (Fallback)',
      stylePreset: style
    };
  } else if (style === 'bright') {
    return {
      url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>',
      isVectorGL: false,
      sessionMode: 'Carto Voyager (Fallback)',
      stylePreset: style
    };
  }

  // OpenStreetMap standard fallback
  return {
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a> contributors',
    isVectorGL: false,
    sessionMode: 'OpenStreetMap Standard (Fallback)',
    stylePreset: style
  };
}

export function setPreferredMapStyle(style: MapStylePreset) {
  if (typeof window !== 'undefined') {
    localStorage.setItem('crave_preferred_map_style', style);
  }
}

export {
  DEFAULT_OPERATIONAL_LOCATION,
  isNativeWebView,
  isAndroidDevice,
  getCurrentDeviceLocation,
  getResilientDeviceLocation,
  getCachedReverseGeocode,
  requestNativeDeviceLocation,
  listenForNativeLocation,
  reverseGeocodeFast,
  formatDisplayAddress,
  cleanAreaAddress,
  getAreaNameFromCoords,
  searchSouthAfricanPlaces,
  parseSouthAfricanAddress,
  getActiveStreetAnchor,
  setActiveStreetAnchor,
  clearActiveStreetAnchor,
  isValidCoordinates
} from './locationService';
export type { LocationData, ResilientLocationResult, GeolocationFailureReason, PlaceSearchResult, StructuredAddressDetails, ActiveStreetAnchor } from './locationService';


