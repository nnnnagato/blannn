/** Clima y búsqueda de ciudades con Open-Meteo (sin clave, sin cuenta). */
export interface WeatherNow {
  temp: number;
  code: number;
  at: number;
}
export interface GeoHit {
  name: string;
  lat: number;
  lon: number;
  label: string;
}

const TTL = 15 * 60_000;
let cache: { key: string; data: WeatherNow } | null = null;

export async function fetchWeather(lat: number, lon: number, unit: "c" | "f"): Promise<WeatherNow> {
  const key = `${lat},${lon},${unit}`;
  if (cache && cache.key === key && Date.now() - cache.data.at < TTL) return cache.data;
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code&temperature_unit=${unit === "f" ? "fahrenheit" : "celsius"}`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`clima ${r.status}`);
  const j = (await r.json()) as { current?: { temperature_2m?: number; weather_code?: number } };
  const cur = j.current;
  if (!cur || typeof cur.temperature_2m !== "number") throw new Error("clima: respuesta inesperada");
  const data = { temp: cur.temperature_2m, code: cur.weather_code ?? 0, at: Date.now() };
  cache = { key, data };
  return data;
}

export async function searchCity(q: string, lang: string): Promise<GeoHit[]> {
  const query = q.trim();
  if (query.length < 2) return [];
  const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=6&language=${lang}&format=json`);
  if (!r.ok) throw new Error(`geo ${r.status}`);
  const j = (await r.json()) as { results?: { name: string; latitude: number; longitude: number; admin1?: string; country?: string }[] };
  return (j.results ?? []).map((x) => ({
    name: x.name,
    lat: x.latitude,
    lon: x.longitude,
    label: [x.name, x.admin1, x.country].filter(Boolean).join(", "),
  }));
}

/** Código WMO → icono del set de blannn + texto. */
export function describe(code: number, es: boolean): { icon: string; text: string } {
  const pick = (icon: string, a: string, b: string) => ({ icon, text: es ? a : b });
  if (code === 0) return pick("sun", "Despejado", "Clear");
  if (code <= 2) return pick("sun", "Algo nublado", "Partly cloudy");
  if (code === 3) return pick("cloud", "Nublado", "Overcast");
  if (code === 45 || code === 48) return pick("cloud", "Niebla", "Fog");
  if (code >= 71 && code <= 77) return pick("cloud", "Nieve", "Snow");
  if (code >= 95) return pick("cloud", "Tormenta", "Storm");
  return pick("rain", "Lluvia", "Rain");
}
