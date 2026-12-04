import React, { useCallback, useEffect, useState } from 'react';
import { Icon } from '../icons.jsx';

// Zip codes are remembered in this browser only, same as the previous Hub.
const ZIPS_KEY = 'dinto_hub_weather_zips';
const ACTIVE_KEY = 'dinto_hub_weather_active_zip';
const DEFAULT_ZIP = '06762';

// Open-Meteo weather codes -> label and icon name.
const CODES = {
  0: ['Clear', 'sun'], 1: ['Mainly clear', 'sun'], 2: ['Partly cloudy', 'cloud'], 3: ['Overcast', 'cloud'],
  45: ['Fog', 'fog'], 48: ['Fog', 'fog'],
  51: ['Light drizzle', 'rain'], 53: ['Drizzle', 'rain'], 55: ['Dense drizzle', 'rain'],
  56: ['Freezing drizzle', 'rain'], 57: ['Freezing drizzle', 'rain'],
  61: ['Light rain', 'rain'], 63: ['Rain', 'rain'], 65: ['Heavy rain', 'rain'],
  66: ['Freezing rain', 'rain'], 67: ['Freezing rain', 'rain'],
  71: ['Light snow', 'snow'], 73: ['Snow', 'snow'], 75: ['Heavy snow', 'snow'], 77: ['Snow grains', 'snow'],
  80: ['Rain showers', 'rain'], 81: ['Rain showers', 'rain'], 82: ['Violent showers', 'rain'],
  85: ['Snow showers', 'snow'], 86: ['Snow showers', 'snow'],
  95: ['Thunderstorm', 'storm'], 96: ['Thunderstorm with hail', 'storm'], 99: ['Thunderstorm with hail', 'storm'],
};
const lookup = (code) => CODES[code] || ['Unknown', 'cloud'];

function readZips() {
  let zips = [];
  try { zips = JSON.parse(localStorage.getItem(ZIPS_KEY) || '[]'); } catch { zips = []; }
  if (!Array.isArray(zips) || !zips.length) zips = [DEFAULT_ZIP];
  let active = '';
  try { active = localStorage.getItem(ACTIVE_KEY) || ''; } catch { active = ''; }
  if (!zips.includes(active)) active = zips[0];
  return { zips, active };
}

function writeZips(zips, active) {
  try {
    localStorage.setItem(ZIPS_KEY, JSON.stringify(zips));
    localStorage.setItem(ACTIVE_KEY, active);
  } catch { /* private mode: the choice just lasts this visit */ }
}

async function fetchWeather(zip) {
  const geoRes = await fetch(`https://api.zippopotam.us/us/${zip}`);
  if (!geoRes.ok) throw new Error('Zip code not found');
  const geo = await geoRes.json();
  const place = geo.places && geo.places[0];
  if (!place) throw new Error('Zip code not found');
  const wRes = await fetch(
    `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}` +
    '&current=temperature_2m,weather_code' +
    '&daily=temperature_2m_max,temperature_2m_min' +
    '&hourly=temperature_2m,precipitation_probability,weather_code' +
    '&temperature_unit=fahrenheit&timezone=auto&forecast_days=2',
  );
  if (!wRes.ok) throw new Error('Weather lookup failed');
  const w = await wRes.json();
  const [label, icon] = lookup(w.current.weather_code);

  const now = w.current.time ? w.current.time.slice(0, 13) : new Date().toISOString().slice(0, 13);
  let start = w.hourly.time.findIndex((t) => t.slice(0, 13) >= now);
  if (start === -1) start = 0;
  const hourly = [];
  for (let i = start; i < Math.min(start + 12, w.hourly.time.length); i += 1) {
    hourly.push({
      time: w.hourly.time[i],
      temp: Math.round(w.hourly.temperature_2m[i]),
      precip: w.hourly.precipitation_probability[i],
      icon: lookup(w.hourly.weather_code[i])[1],
    });
  }
  return {
    place: `${place['place name']}, ${place['state abbreviation']}`,
    temp: Math.round(w.current.temperature_2m),
    high: Math.round(w.daily.temperature_2m_max[0]),
    low: Math.round(w.daily.temperature_2m_min[0]),
    label,
    icon,
    hourly,
  };
}

export default function Weather() {
  const [{ zips, active }, setZipState] = useState(readZips);
  const [data, setData] = useState({});
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [adding, setAdding] = useState(false);
  const [zipInput, setZipInput] = useState('');
  const [hourlyOpen, setHourlyOpen] = useState(false);

  const load = useCallback(async (zip) => {
    setError('');
    setLoading(true);
    try {
      const w = await fetchWeather(zip);
      setData((d) => ({ ...d, [zip]: w }));
    } catch (err) {
      setError(err.message || 'Weather is unavailable right now');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (active && !data[active]) load(active);
  }, [active, data, load]);

  const choose = (zip) => {
    writeZips(zips, zip);
    setZipState({ zips, active: zip });
    setHourlyOpen(false);
  };

  const remove = (zip) => {
    const next = zips.filter((z) => z !== zip);
    const nextActive = active === zip ? next[0] : active;
    writeZips(next, nextActive);
    setZipState({ zips: next, active: nextActive });
  };

  const add = (e) => {
    e.preventDefault();
    const zip = zipInput.trim();
    if (!/^\d{5}$/.test(zip)) { setError('Enter a 5-digit zip code'); return; }
    const next = zips.includes(zip) ? zips : [...zips, zip];
    writeZips(next, zip);
    setZipState({ zips: next, active: zip });
    setZipInput('');
    setAdding(false);
    setHourlyOpen(false);
  };

  const w = data[active];

  return (
    <section className="card" aria-labelledby="wx-h" style={{ padding: 18 }}>
      <div className="card-head" style={{ marginBottom: 0 }}>
        <h2 id="wx-h">Weather</h2>
        <span className="tiny muted">{w ? w.place : active}</span>
      </div>

      {error && <p className="tiny" style={{ color: 'var(--danger)', marginTop: 8 }} role="alert">{error}</p>}

      {w ? (
        <button
          type="button"
          className="wx"
          onClick={() => setHourlyOpen((o) => !o)}
          aria-expanded={hourlyOpen}
          style={{ background: 'transparent', border: 0, padding: 0, textAlign: 'left', width: '100%' }}
        >
          <Icon name={w.icon} size={40} stroke={1.6} />
          <span>
            <span className="temp" style={{ display: 'block' }}>{w.temp}°F</span>
            <span className="small muted">{w.label} · H {w.high}° L {w.low}°</span>
          </span>
        </button>
      ) : (
        <p className="small muted" style={{ marginTop: 12 }}>{loading ? 'Loading weather…' : 'No weather to show'}</p>
      )}

      {hourlyOpen && w && (
        <div style={{ display: 'flex', gap: 10, overflowX: 'auto', marginTop: 12, paddingBottom: 4 }}>
          {w.hourly.map((h) => (
            <div key={h.time} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, minWidth: 44, fontSize: 12 }}>
              <span className="muted">{new Date(h.time).toLocaleTimeString('en-US', { hour: 'numeric' })}</span>
              <span style={{ color: 'var(--accent-400)' }}><Icon name={h.icon} size={18} /></span>
              <span>{h.temp}°</span>
              <span className="muted">{h.precip}%</span>
            </div>
          ))}
        </div>
      )}

      <div className="pill-row">
        {zips.map((z) => (
          <span key={z} style={{ display: 'inline-flex', alignItems: 'center' }}>
            <button type="button" className={`pill ${z === active ? 'on' : ''}`} onClick={() => choose(z)} aria-pressed={z === active}>
              {data[z] ? data[z].place.split(',')[0] : z}
            </button>
            {zips.length > 1 && (
              <button
                type="button"
                className="note-line x"
                style={{ background: 'transparent', padding: '0 4px', color: 'var(--muted)', border: 0 }}
                aria-label={`Remove ${z}`}
                onClick={() => remove(z)}
              >
                ×
              </button>
            )}
          </span>
        ))}
        {adding ? (
          <form onSubmit={add} style={{ display: 'flex', gap: 6 }}>
            <label className="sr-only" htmlFor="zip-add">Zip code</label>
            <input
              id="zip-add"
              className="input"
              style={{ minHeight: 32, width: 96, padding: '0 8px' }}
              inputMode="numeric"
              maxLength={5}
              autoFocus
              placeholder="Zip"
              value={zipInput}
              onChange={(e) => setZipInput(e.target.value)}
            />
            <button type="submit" className="btn small" style={{ minHeight: 32 }}>Add</button>
          </form>
        ) : (
          <button type="button" className="pill" onClick={() => setAdding(true)}>+ Add zip</button>
        )}
      </div>
    </section>
  );
}
