export interface LatLng {
  lat: number;
  lng: number;
}

export interface PedestrianRouteResult {
  distanceMeters: number;
  durationMinutes: number;
  path: LatLng[];
}

const TMAP_APP_KEY = process.env.EXPO_PUBLIC_TMAP_APP_KEY;
const TMAP_TIMEOUT_MS = 10_000;
const ROUTE_CACHE_MAX_ENTRIES = 200;

const routeCache = new Map<string, PedestrianRouteResult>();
const routeInFlight = new Map<string, Promise<PedestrianRouteResult | null>>();

function routeCacheKey(start: LatLng, end: LatLng): string {
  return `${start.lat.toFixed(5)},${start.lng.toFixed(5)}->${end.lat.toFixed(5)},${end.lng.toFixed(5)}`;
}

function setRouteCache(key: string, value: PedestrianRouteResult) {
  if (routeCache.size >= ROUTE_CACHE_MAX_ENTRIES) {
    const oldestKey = routeCache.keys().next().value;
    if (oldestKey !== undefined) routeCache.delete(oldestKey);
  }
  routeCache.set(key, value);
}

/** Tmap 보행자 경로안내 API로 실제 인도/골목을 따라가는 도보 경로를 가져온다. 키가 없거나 요청이 실패하면 null. */
export async function fetchPedestrianRoute(
  start: LatLng,
  end: LatLng
): Promise<PedestrianRouteResult | null> {
  if (!TMAP_APP_KEY) return null;

  const key = routeCacheKey(start, end);
  const cached = routeCache.get(key);
  if (cached) return cached;

  const existing = routeInFlight.get(key);
  if (existing) return existing;

  const task = (async (): Promise<PedestrianRouteResult | null> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TMAP_TIMEOUT_MS);
    try {
      const response = await fetch(
        'https://apis.openapi.sk.com/tmap/routes/pedestrian?version=1&format=json',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            appKey: TMAP_APP_KEY,
          },
          body: JSON.stringify({
            startX: String(start.lng),
            startY: String(start.lat),
            endX: String(end.lng),
            endY: String(end.lat),
            startName: 'start',
            endName: 'end',
            reqCoordType: 'WGS84GEO',
            resCoordType: 'WGS84GEO',
            searchOption: '0',
          }),
          signal: controller.signal,
        }
      );

      if (!response.ok) return null;
      const data = await response.json();
      const features: any[] = data?.features ?? [];
      if (features.length === 0) return null;

      let distanceMeters = 0;
      let durationSeconds = 0;
      const path: LatLng[] = [];

      for (const feature of features) {
        const props = feature.properties ?? {};
        if (typeof props.totalDistance === 'number') distanceMeters = props.totalDistance;
        if (typeof props.totalTime === 'number') durationSeconds = props.totalTime;

        if (feature.geometry?.type === 'LineString') {
          for (const [lng, lat] of feature.geometry.coordinates) {
            path.push({ lat, lng });
          }
        } else if (feature.geometry?.type === 'Point') {
          const [lng, lat] = feature.geometry.coordinates;
          path.push({ lat, lng });
        }
      }

      if (path.length === 0 || distanceMeters === 0) return null;
      const result: PedestrianRouteResult = {
        distanceMeters,
        durationMinutes: Math.max(1, Math.round(durationSeconds / 60)),
        path,
      };
      setRouteCache(key, result);
      return result;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      routeInFlight.delete(key);
    }
  })();

  routeInFlight.set(key, task);
  return task;
}
