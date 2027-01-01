const axios = require('axios');

/**
 * Calculates the Haversine distance between two sets of coordinates in kilometers.
 */
function getHaversineDistance(lat1, lon1, lat2, lon2) {
  const R = 6371; // Earth's radius in kilometers
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Validates and normalizes lat/lng coordinates (supports 0.0 equator/prime-meridian).
 */
function parseCoordinates(lat, lng) {
  if (lat === undefined || lat === null || lat === '' || lng === undefined || lng === null || lng === '') {
    throw new Error('Latitude and longitude are required.');
  }
  const userLat = Number(lat);
  const userLng = Number(lng);
  if (
    !Number.isFinite(userLat) ||
    !Number.isFinite(userLng) ||
    userLat < -90 || userLat > 90 ||
    userLng < -180 || userLng > 180
  ) {
    throw new Error('Invalid coordinates provided.');
  }
  return { userLat, userLng };
}

const PHARMACY_INCLUSION_REGEX =
  /\b(?:medical|medicals|medicine|medicines|chemist|chemists|druggist|druggists|pharmacy|pharmacies|pharma|jan\s+aushadhi|pmbjk|dava|kendra|apothecary)\b|pharma/i;

const EXCLUSION_KEYWORD_REGEX =
  /\b(?:veterinary|animal|pet|eye|scanning|diagnostic|diagnostics|surgeon|gastroenterology|hospital|clinic|nursing|doctor|dental|dentist|homeo|homoeo|homeopathic|homoeopathic|optician|optometrist|physio|physiotherapy|skin|ent|lab|labs|laboratory)\b/i;

const STRONG_PHARMACY_OVERRIDE_REGEX =
  /\b(?:pharmacy|pharmacies|chemist|chemists|druggist|druggists|medical\s+store|medical\s+hall|medicals|jan\s+aushadhi|pmbjk)\b/i;

/**
 * Validates if a place name represents an actual pharmacy/chemist shop and filters out pure clinics/hospitals.
 * Uses whole-word exclusion matching so e.g. "Government Medicals" is NOT falsely excluded by "ent".
 */
function isValidPharmacy(name) {
  if (!name || typeof name !== 'string') return false;

  if (!PHARMACY_INCLUSION_REGEX.test(name)) {
    return false;
  }

  if (EXCLUSION_KEYWORD_REGEX.test(name) && !STRONG_PHARMACY_OVERRIDE_REGEX.test(name)) {
    return false;
  }

  return true;
}

/**
 * Checks if a place name indicates a generic medicine store (Jan Aushadhi, Davadost, etc.)
 */
function isGenericPharmacy(name) {
  if (!name || typeof name !== 'string') return false;
  const nameLower = name.toLowerCase();
  return nameLower.includes('generic') ||
    nameLower.includes('jan aushadhi') ||
    nameLower.includes('dava') ||
    nameLower.includes('discount') ||
    nameLower.includes('pmbjk') ||
    nameLower.includes('cooperative') ||
    nameLower.includes('government');
}

function isAbortError(err, signal) {
  return Boolean(signal?.aborted || err?.code === 'ERR_CANCELED' || err?.name === 'CanceledError');
}

function resolveExplicitOpenStatus(place) {
  if (typeof place?.opening_hours?.open_now === 'boolean') {
    return place.opening_hours.open_now;
  }
  if (typeof place?.open_now === 'boolean') {
    return place.open_now;
  }
  return null;
}

/**
 * Fallback OSM Overpass Method
 */
async function locatePharmaciesOSM(lat, lng, radius = 20000, options = {}) {
  const { signal } = options || {};
  const { userLat, userLng } = parseCoordinates(lat, lng);

  const overpassQuery = `
    [out:json][timeout:8];
    (
      node["amenity"="pharmacy"](around:${radius}, ${userLat}, ${userLng});
      way["amenity"="pharmacy"](around:${radius}, ${userLat}, ${userLng});
    );
    out center;
  `;

  const overpassInstances = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
    'https://lz4.overpass-api.de/api/interpreter'
  ];

  let response = null;
  let lastError = null;

  for (const url of overpassInstances) {
    if (signal?.aborted) {
      throw new Error('Request aborted');
    }
    try {
      console.log(`🌐 Querying OSM Overpass API at: ${url}...`);
      response = await axios.post(url, overpassQuery, {
        headers: { 'Content-Type': 'text/plain', 'User-Agent': 'MedVerifyApp/1.0' },
        timeout: 8000,
        ...(signal ? { signal } : {}),
      });
      console.log(`✅ OSM Overpass query succeeded on: ${url}`);
      break;
    } catch (err) {
      if (isAbortError(err, signal)) {
        throw err;
      }
      lastError = err;
      console.error(`⚠️ OSM query failed on instance ${url}: ${err.message}`);
    }
  }

  if (!response) {
    console.error('❌ All OSM Overpass API instances failed.');
    throw new Error(`All OSM Overpass instances failed: ${lastError?.message || 'unknown error'}`);
  }

  const elements = response.data?.elements || [];
  const namedElements = elements.filter(el => el.tags && el.tags.name);

  const osmPharmacies = namedElements
    .map(el => {
      const tags = el.tags || {};
      const shopLat = el.lat ?? el.center?.lat;
      const shopLng = el.lon ?? el.center?.lon;
      if (!Number.isFinite(shopLat) || !Number.isFinite(shopLng)) {
        return null;
      }

      const name = tags.name || 'Local Pharmacy';
      if (!isValidPharmacy(name)) {
        return null;
      }

      const distanceKm = getHaversineDistance(userLat, userLng, shopLat, shopLng);

      const addressParts = [
        tags['addr:housenumber'], tags['addr:street'], tags['addr:suburb'],
        tags['addr:city'], tags['addr:postcode']
      ].filter(Boolean);

      const fullAddress = addressParts.length > 0 ? addressParts.join(', ') : 'Registered pharmacy location';
      const isGeneric = isGenericPharmacy(name);

      const openingHours = typeof tags.opening_hours === 'string' ? tags.opening_hours.trim() : '';
      return {
        id: `osm-${el.id}`,
        name,
        address: fullAddress,
        phone: tags.phone || tags['contact:phone'] || 'Call not listed',
        website: `https://www.google.com/maps/search/?api=1&query=${shopLat},${shopLng}`,
        latitude: shopLat,
        longitude: shopLng,
        distanceKm: parseFloat(distanceKm.toFixed(2)),
        isOpen: openingHours === '24/7' ? true : null,
        statusText: openingHours ? `Hours: ${openingHours}` : 'Hours unknown',
        isPartner: isGeneric
      };
    })
    .filter(Boolean);

  const genericOsm = osmPharmacies.filter(p => p.isPartner);
  if (genericOsm.length > 0) {
    genericOsm.sort((a, b) => a.distanceKm - b.distanceKm);
    return genericOsm.slice(0, 15);
  }

  osmPharmacies.sort((a, b) => a.distanceKm - b.distanceKm);
  return osmPharmacies.slice(0, 15);
}

let cachedToken = null;
let tokenExpiry = 0;
let inFlightTokenPromise = null;

/**
 * Resolve Ola Maps credentials: OAuth client credentials or static OLAMAPS_API_KEY.
 * Singleflight-coalesces concurrent OAuth token refreshes via inFlightTokenPromise.
 * Returns { type: 'oauth', token } or { type: 'api_key', apiKey } or throws if unconfigured.
 */
async function getOlaMapsAuth() {
  const clientId = process.env.OLAMAPS_CLIENT_ID?.trim();
  const clientSecret = process.env.OLAMAPS_CLIENT_SECRET?.trim();
  const staticApiKey = process.env.OLAMAPS_API_KEY?.trim();

  if (clientId && clientSecret) {
    if (cachedToken && tokenExpiry > Date.now() + 60000) {
      return { type: 'oauth', token: cachedToken };
    }

    if (!inFlightTokenPromise) {
      console.log('🔑 Requesting new Ola Maps OAuth token...');
      inFlightTokenPromise = (async () => {
        const response = await axios.post(
          'https://api.olamaps.io/auth/v1/token',
          new URLSearchParams({
            grant_type: 'client_credentials',
            client_id: clientId,
            client_secret: clientSecret
          }),
          {
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            timeout: 8000
          }
        );

        if (response.data?.access_token) {
          cachedToken = response.data.access_token;
          const expiresInMs = (response.data.expires_in || 86400) * 1000;
          tokenExpiry = Date.now() + expiresInMs;
          console.log('✅ Ola Maps token renewed successfully.');
          return { type: 'oauth', token: cachedToken };
        }
        throw new Error('No access_token present in Ola Maps OAuth response.');
      })().finally(() => {
        inFlightTokenPromise = null;
      });
    }

    try {
      return await inFlightTokenPromise;
    } catch (err) {
      console.error('❌ Ola Maps OAuth flow failed:', err.response?.data || err.message);
      if (staticApiKey) {
        return { type: 'api_key', apiKey: staticApiKey };
      }
      throw err;
    }
  }

  if (staticApiKey) {
    return { type: 'api_key', apiKey: staticApiKey };
  }

  throw new Error('Ola Maps credentials (OLAMAPS_CLIENT_ID/SECRET or OLAMAPS_API_KEY) are not configured.');
}

function buildOlaRequestConfig(auth, params, requestId, options = {}) {
  const { signal, timeout = 8000 } = options || {};
  const queryParams = { ...params };
  const headers = { 'X-Request-Id': requestId };

  if (auth.type === 'oauth') {
    headers.Authorization = `Bearer ${auth.token}`;
  } else {
    queryParams.api_key = auth.apiKey;
  }

  return {
    params: queryParams,
    headers,
    timeout,
    ...(signal ? { signal } : {}),
  };
}

/**
 * Fetch generic & nearby pharmacies from Ola Maps API
 */
async function locatePharmaciesOla(lat, lng, radius = 20000, options = {}) {
  const { signal } = options || {};
  const { userLat, userLng } = parseCoordinates(lat, lng);
  if (signal?.aborted) {
    throw new Error('Request aborted');
  }
  console.log(`🌐 Searching Ola Maps API within ${radius}m...`);

  const auth = await getOlaMapsAuth();
  if (signal?.aborted) {
    throw new Error('Request aborted');
  }
  const textSearchUrl = 'https://api.olamaps.io/places/v1/textsearch';

  const searchQueries = ['generic pharmacy', 'Jan Aushadhi', 'generic medical store'];
  const allPredictions = [];
  const seenPlaceIds = new Set();
  let textSearchErrors = 0;

  const searchResponses = await Promise.all(
    searchQueries.map(async (query) => {
      try {
        const response = await axios.get(
          textSearchUrl,
          buildOlaRequestConfig(
            auth,
            { input: query, location: `${userLat},${userLng}`, radius },
            `medverify-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            { signal, timeout: 8000 }
          )
        );
        return { predictions: response.data?.predictions || [] };
      } catch (err) {
        if (isAbortError(err, signal)) {
          throw err;
        }
        console.error(`⚠️ Ola Maps Text Search failed for "${query}":`, err.message);
        return { error: err };
      }
    })
  );

  for (const outcome of searchResponses) {
    if (outcome.error) {
      textSearchErrors++;
      continue;
    }
    for (const place of outcome.predictions) {
      const id = place.place_id;
      if (id && !seenPlaceIds.has(id)) {
        seenPlaceIds.add(id);
        allPredictions.push(place);
      }
    }
  }

  let olaPharmacies = [];
  if (allPredictions.length > 0) {
    console.log(`✅ Ola Maps Text Search returned ${allPredictions.length} unique locations`);
    olaPharmacies = allPredictions
      .map(place => {
        const name = place.name || place.structured_formatting?.main_text || 'Pharmacy';
        const address = place.formatted_address || place.structured_formatting?.secondary_text || 'Address not listed';

        if (!isValidPharmacy(name) || !isGenericPharmacy(name)) {
          return null;
        }

        const shopLat = place.geometry?.location?.lat;
        const shopLng = place.geometry?.location?.lng;
        const hasShopCoords = Number.isFinite(shopLat) && Number.isFinite(shopLng);

        let distanceKm = 0;
        if (hasShopCoords) {
          distanceKm = getHaversineDistance(userLat, userLng, shopLat, shopLng);
        } else if (Number.isFinite(place.distance_meters)) {
          distanceKm = place.distance_meters / 1000;
        }

        const googleMapsUrl = hasShopCoords
          ? `https://www.google.com/maps/search/?api=1&query=${shopLat},${shopLng}`
          : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(name + ' ' + address)}`;

        return {
          id: `ola-${place.place_id || Date.now() + Math.random()}`,
          name,
          address,
          phone: 'Call not listed',
          website: googleMapsUrl,
          latitude: hasShopCoords ? shopLat : null,
          longitude: hasShopCoords ? shopLng : null,
          distanceKm: parseFloat(distanceKm.toFixed(2)),
          isOpen: resolveExplicitOpenStatus(place),
          statusText: 'Ola Maps Verified Generic Location',
          isPartner: true
        };
      })
      .filter(Boolean);
  }

  if (olaPharmacies.length > 0) {
    olaPharmacies.sort((a, b) => a.distanceKm - b.distanceKm);
    return olaPharmacies.slice(0, 15);
  }

  if (signal?.aborted) {
    throw new Error('Request aborted');
  }

  // Fallback to Ola Nearby Search for standard pharmacies
  console.log('⚠️ No generic pharmacies found in Ola database. Querying nearby standard pharmacies...');
  const fallbackResponse = await axios.get(
    'https://api.olamaps.io/places/v1/nearbysearch',
    buildOlaRequestConfig(
      auth,
      { layers: 'venue', types: 'pharmacy', location: `${userLat},${userLng}`, radius, withCentroid: true },
      `medverify-fallback-${Date.now()}`,
      { signal, timeout: 8000 }
    )
  );

  const results = fallbackResponse.data?.predictions || [];
  if (results.length > 0) {
    console.log(`✅ Ola Maps Fallback returned ${results.length} standard pharmacies`);
    const standardPharmacies = results
      .map(place => {
        const name = place.structured_formatting?.main_text || place.description || 'Pharmacy';
        if (!isValidPharmacy(name)) {
          return null;
        }

        const address = place.structured_formatting?.secondary_text || place.description || 'Address not listed';
        const shopLat = place.geometry?.location?.lat;
        const shopLng = place.geometry?.location?.lng;
        const hasShopCoords = Number.isFinite(shopLat) && Number.isFinite(shopLng);

        let distanceKm = 0;
        if (hasShopCoords) {
          distanceKm = getHaversineDistance(userLat, userLng, shopLat, shopLng);
        } else if (Number.isFinite(place.distance_meters)) {
          distanceKm = place.distance_meters / 1000;
        }

        const googleMapsUrl = hasShopCoords
          ? `https://www.google.com/maps/search/?api=1&query=${shopLat},${shopLng}`
          : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(name + ' ' + address)}`;

        return {
          id: `ola-${place.place_id || Date.now() + Math.random()}`,
          name,
          address,
          phone: 'Call not listed',
          website: googleMapsUrl,
          latitude: hasShopCoords ? shopLat : null,
          longitude: hasShopCoords ? shopLng : null,
          distanceKm: parseFloat(distanceKm.toFixed(2)),
          isOpen: resolveExplicitOpenStatus(place),
          statusText: 'Ola Maps Verified Location',
          isPartner: false
        };
      })
      .filter(Boolean);

    standardPharmacies.sort((a, b) => a.distanceKm - b.distanceKm);
    return standardPharmacies.slice(0, 15);
  }

  if (textSearchErrors === searchQueries.length && results.length === 0) {
    throw new Error('Ola Maps search requests failed.');
  }

  return [];
}

/**
 * Primary location API: Uses Ola Maps (falls back to OpenStreetMap if unavailable)
 */
async function locatePharmacies(lat, lng, radius = 20000, options = {}) {
  const { signal } = options || {};
  parseCoordinates(lat, lng);
  console.log(`🌐 Searching pharmacies within ${radius}m...`);

  try {
    const olaPharmacies = await locatePharmaciesOla(lat, lng, radius, options);
    if (olaPharmacies && olaPharmacies.length > 0) {
      return olaPharmacies;
    }
  } catch (olaErr) {
    if (isAbortError(olaErr, signal)) {
      throw olaErr;
    }
    console.warn(`⚠️ Ola Maps unavailable (${olaErr.message}). Falling back to OpenStreetMap...`);
  }

  try {
    return await locatePharmaciesOSM(lat, lng, radius, options);
  } catch (osmErr) {
    if (isAbortError(osmErr, signal)) {
      throw osmErr;
    }
    console.error('❌ OSM pharmacy fallback failed:', osmErr.message);
    return [];
  }
}

function formatCompactLocation(primary, secondary) {
  const cleanPrimary = typeof primary === 'string' ? primary.trim() : '';
  const cleanSecondary = typeof secondary === 'string' ? secondary.trim() : '';
  if (cleanPrimary && cleanSecondary && cleanPrimary.toLowerCase() !== cleanSecondary.toLowerCase()) {
    return `${cleanPrimary}, ${cleanSecondary}`;
  }
  return cleanPrimary || cleanSecondary || null;
}

/**
 * Resolves latitude/longitude into a concise human-readable place name (e.g. "Phagwara, Punjab").
 * Uses Ola Maps reverse geocoding first when configured, falling back to OSM Nominatim.
 * Caching is handled by the route layer (locationCache in routes/generic.js).
 */
async function reverseGeocodeLocation(lat, lng, options = {}) {
  const { signal } = options || {};
  const { userLat, userLng } = parseCoordinates(lat, lng);
  if (signal?.aborted) {
    return null;
  }

  let resolvedName = null;

  try {
    const auth = await getOlaMapsAuth();
    if (signal?.aborted) {
      return null;
    }
    const requestId = `medverify-revgeo-${Date.now()}`;
    const olaRes = await axios.get(
      'https://api.olamaps.io/places/v1/reverse-geocode',
      buildOlaRequestConfig(
        auth,
        { latlng: `${userLat},${userLng}` },
        requestId,
        { signal, timeout: 5000 }
      )
    );

    const firstResult = olaRes.data?.results?.[0];
    const components = Array.isArray(firstResult?.address_components)
      ? firstResult.address_components
      : [];

    const findComponent = (type) =>
      components.find((c) => Array.isArray(c.types) && c.types.includes(type))?.long_name;

    const city =
      findComponent('locality') ||
      findComponent('sublocality_level_1') ||
      findComponent('administrative_area_level_2');
    const state = findComponent('administrative_area_level_1');
    resolvedName = formatCompactLocation(city, state);

    if (!resolvedName && typeof firstResult?.formatted_address === 'string') {
      const parts = firstResult.formatted_address
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part && !/^\d{5,6}$/.test(part));
      if (parts.length >= 2) {
        resolvedName = formatCompactLocation(parts[Math.max(0, parts.length - 3)], parts[parts.length - 2]);
      } else {
        resolvedName = parts[0] || null;
      }
    }
  } catch (olaErr) {
    if (isAbortError(olaErr, signal)) {
      return null;
    }
    console.warn(`⚠️ Ola reverse geocode skipped/failed (${olaErr.message}). Falling back to Nominatim...`);
  }

  if (!resolvedName && !signal?.aborted) {
    try {
      const nomRes = await axios.get('https://nominatim.openstreetmap.org/reverse', {
        params: {
          format: 'jsonv2',
          lat: userLat,
          lon: userLng,
          zoom: 12,
          addressdetails: 1
        },
        headers: {
          'User-Agent': 'MedVerifyApp/1.0',
          'Accept-Language': 'en'
        },
        timeout: 5000,
        ...(signal ? { signal } : {}),
      });

      const addr = nomRes.data?.address || {};
      const city =
        addr.city ||
        addr.town ||
        addr.village ||
        addr.suburb ||
        addr.municipality ||
        addr.state_district ||
        addr.county;
      const state = addr.state;
      resolvedName = formatCompactLocation(city, state) || nomRes.data?.name || null;
    } catch (nomErr) {
      if (!isAbortError(nomErr, signal)) {
        console.warn(`⚠️ Nominatim reverse geocode failed: ${nomErr.message}`);
      }
    }
  }

  return resolvedName;
}

module.exports = {
  locatePharmacies,
  locatePharmaciesOla,
  locatePharmaciesOSM,
  reverseGeocodeLocation,
  isValidPharmacy,
  isGenericPharmacy,
  parseCoordinates,
};
