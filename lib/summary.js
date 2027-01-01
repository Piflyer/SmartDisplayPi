// Hourly summary written by Gemini, from data the server has already cached.
const { generate } = require('./gemini');

function createSummary({ apiKey, model }) {
  let cache = null; // { key, value }

  return async function getSummary({ userName, refresh, weather, events }) {
    if (!apiKey) {
      return {
        summary: 'Hourly summary is not available. Please configure Gemini API key.',
        timestamp: new Date().toISOString(),
      };
    }
    const now = new Date();
    const key = `${now.toDateString()} ${now.getHours()} ${userName}`;
    if (!refresh && cache?.key === key) return cache.value;

    try {
      const summary = await generate({ apiKey, model }, buildPrompt(userName, describe(now, weather, events)));
      cache = { key, value: { summary, timestamp: now.toISOString() } };
      return cache.value;
    } catch (error) {
      console.error('Summary failed:', error.message);
      if (cache) return { ...cache.value, note: 'Using cached data due to error' };
      throw error;
    }
  };
}

function describe(now, weather, events) {
  const hour = now.getHours();
  const timeOfDay = hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening';
  const weekend = now.getDay() === 0 || now.getDay() === 6;
  const parts = [`Current Time Context: It's currently ${timeOfDay} (${hour}:00) on a ${weekend ? 'weekend' : 'weekday'}.`];

  if (weather) {
    const { current: c, daily: d, hourly: h } = weather;
    parts.push(`Weather: Current temperature ${Math.round(c.temperature_2m)}°F, humidity ${c.relative_humidity_2m}%, wind speed ${c.wind_speed_10m} mph, wind direction ${c.wind_direction_10m}°, wind gusts ${c.wind_gusts_10m} mph, UV index ${c.uv_index ?? 'N/A'}. Today's forecast: High ${Math.round(d.temperature_2m_max[0])}°F, Low ${Math.round(d.temperature_2m_min[0])}°F, max wind speed ${d.wind_speed_10m_max[0]} mph, max wind gusts ${d.wind_gusts_10m_max[0]} mph, precipitation probability ${d.precipitation_probability_max[0]}%, max UV index ${d.uv_index_max?.[0] ?? 'N/A'}.`);
    // Forecast times are local to the forecast location, like current.time.
    const start = h.time.findIndex((t) => t > (c.time || ''));
    const next = start < 0 ? [] : h.time.slice(start, start + 6).map((t, i) =>
      `${t.slice(11, 16)} will be ${Math.round(h.temperature_2m[start + i])}°F with ${h.precipitation_probability[start + i]}% chance of rain`);
    if (next.length) parts.push(`Next few hours: ${next.join(', ')}.`);
  }

  const listed = events.filter((e) => e.summary?.trim()).map((e) => {
    const day = new Date(e.start.dateTime || `${e.start.date}T00:00:00`);
    const time = e.start.dateTime
      ? day.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
      : 'All day';
    return `${day.toLocaleDateString('en-US', { weekday: 'long' })} ${time} - ${e.summary.trim().slice(0, 200)}`;
  });
  parts.push(`Today is ${now.toLocaleDateString('en-US', { weekday: 'long' })}.`);
  parts.push(`Calendar Events: ${listed.join(', ') || 'No upcoming events scheduled'}.`);
  return parts.join(' ');
}

function buildPrompt(userName, dataSummary) {
  return `You are a warm, friendly, and conversational AI assistant. Given the following detailed weather and schedule information, create a natural, engaging overview that feels like a friend checking in. Be contextual about the time of day and make the language feel natural and human.

Data: ${dataSummary}

IMPORTANT: Generate ONLY the HTML content without any markdown code blocks, backticks, or formatting wrappers. Return pure HTML that can be directly inserted into a webpage.

Context Guidelines:
- Reference the time of day naturally (morning, afternoon, evening)
- Mention how the weather will affect the rest of the day
- Be conversational and warm, not robotic
- Consider if it's a weekday or weekend
- Highlight any precipitation or weather changes coming up
- Make clothing recommendations feel natural and helpful
- Include UV index information and sun protection recommendations when relevant
- IMPORTANT: Only mention calendar events that are explicitly provided in the data
- Do NOT create or invent any calendar events that are not in the provided data
- If no calendar events are provided, simply state "No upcoming events scheduled" or similar

For wind analysis:
- Clothing: Consider wind chill, precipitation, and temperature to recommend appropriate layers (light jacket for 5-15 mph, heavier jacket for 15+ mph, windbreaker for gusty conditions, rain gear if precipitation expected)
- Be proactive and suggest things to do based on the weather and events and the weather forecast. (ie: tell user to apply sunscreen if it's sunny and warm or reschedule an outdoor activity if it's going to rain)
- Sailing: Assess suitability based on wind speed (5-15 mph: good, 15-25 mph: fun and thrilling, 25+ mph: not recommended) and gust conditions

Please provide a natural, conversational summary with the following HTML structure and formatting:

1. **Introduction Header**: Use <h1> tags for the greeting and weather introduction
   - Start with: <h1>Hey [userName],</h1> (use the exact name "${userName}" if provided, otherwise use "there")
   - Follow with detailed weather info in <h1> tags: <h1>The day is shaping up to be [weather description], with a current temperature of <span class="weather-highlight">[current temp]°F</span> (High: <span class="weather-highlight">[high]°F</span>, Low: <span class="weather-highlight">[low]°F</span>). Humidity is at <span class="weather-highlight">[humidity]%</span> with winds from the [wind direction] at <span class="weather-highlight">[wind speed] mph</span> and gusts up to <span class="weather-highlight">[wind gusts] mph</span>.</h1>

2. **Wind Analysis Section**: Add a brief wind analysis after the weather info
   - Use <h2> for header: <h2>Wind Analysis:</h2>
   - Include clothing recommendations based on wind, temperature, and precipitation conditions
   - Assess sailing suitability based on wind speed and gusts
   - Format as: <p>For clothing: [clothing advice based on wind, temperature, and precipitation]. For sailing: [sailing assessment - suitable/not suitable/conditions].</p>

3. **Events Section**: 
   - Use <h2> for section headers: <h2>Today's Events:</h2> and <h2>Tomorrow's Events:</h2>
   - Separate today's and tomorrow's events clearly
   - Use proper HTML bullet points with <ul> and <li> tags
   - Format each event as: <li><strong>[time]</strong> : [event name]</li>
   - For all-day events use: <li><strong>All day</strong> : [event name]</li>

4. **Reminders Section**:
   - Use <h2> for header: <h2>A couple of reminders to keep in mind:</h2>
   - Use <ul> and <li> tags for bullet points
   - Format as: <li><strong>[reminder text]</strong></li>

5. **Daily Affirmation**: Add a motivational daily affirmation
   - Use <h2> for header: <h2 class="daily-affirmation">Daily Affirmation:</h2>
   - Include an inspiring, positive message that fits the day's context
   - Format as: <h3>[inspiring affirmation message]</h3>


Example structure (return exactly like this, no code blocks):
<h1>Hey Tim,</h1>
<h1>Good morning! It's shaping up to be a beautiful day with a current temperature of <span class="weather-highlight">67.4°F</span> (High: <span class="weather-highlight">72°F</span>, Low: <span class="weather-highlight">58°F</span>). The humidity is at <span class="weather-highlight">79%</span> with gentle winds from the northeast at <span class="weather-highlight">8 mph</span> and gusts up to <span class="weather-highlight">15 mph</span>. Perfect weather for getting outside!</h1>

<h2>Wind Analysis:</h2>
<p>For clothing: A light jacket should keep you comfortable with these gentle breezes. For sailing: Great conditions with steady 8 mph winds and manageable 15 mph gusts - perfect for a relaxing sail!</p>

<h2>Today's Events:</h2>
<ul>
<li><strong>All day</strong> : Test</li>
<li><strong>1:00 AM</strong> : Test #1</li>
<li><strong>12:00 PM</strong> : Brunch</li>
</ul>

<h2>Tomorrow's Events:</h2>
<ul>
<li><strong>All day</strong> : Bowdoin Move in</li>
</ul>

<h2>A couple of reminders to keep in mind:</h2>
<ul>
<li><strong>Don't forget to take a moment to enjoy this beautiful weather!</strong></li>
<li><strong>Stay hydrated and energized for your day ahead.</strong></li>
</ul>

<h2 class="daily-affirmation">Daily Affirmation:</h2>
<h3>Embrace the gentle energy of this morning and let it carry you through whatever challenges come your way today.</h3>

Keep the tone warm, friendly, and conversational while maintaining a clean, modern feel. Use the actual user name provided, not placeholder text. Make the daily affirmation inspiring and relevant to the day's weather and events. Be natural and contextual about the time of day and weather conditions. Return ONLY the HTML content without any markdown formatting or code blocks. If you feel like there is something additional to add, add it.`;
}

module.exports = { createSummary };
