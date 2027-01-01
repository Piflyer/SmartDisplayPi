const { getJson } = require('./http');

const FIELDS = {
  current: ['temperature_2m', 'weather_code', 'relative_humidity_2m', 'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m', 'uv_index'],
  hourly: ['temperature_2m', 'weather_code', 'precipitation_probability', 'wind_speed_10m', 'uv_index'],
  daily: ['weather_code', 'temperature_2m_max', 'temperature_2m_min', 'precipitation_probability_max', 'wind_speed_10m_max', 'wind_gusts_10m_max', 'wind_direction_10m_dominant', 'uv_index_max', 'sunrise', 'sunset'],
};

// Only the fields the display uses, so the snapshot stays small.
async function getWeather({ lat, lon }) {
  const params = new URLSearchParams({
    latitude: lat,
    longitude: lon,
    forecast_days: 5,
    temperature_unit: 'fahrenheit',
    wind_speed_unit: 'mph',
    timezone: 'auto',
  });
  for (const [group, fields] of Object.entries(FIELDS)) params.set(group, fields.join(','));
  const { current, hourly, daily } = await getJson(`https://api.open-meteo.com/v1/forecast?${params}`);
  return { current, hourly, daily };
}

module.exports = { getWeather };
