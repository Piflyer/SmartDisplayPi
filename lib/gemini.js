const { getJson } = require('./http');

// Sends one prompt to Gemini and returns its text.
async function generate({ apiKey, model }, prompt, generationConfig) {
  const data = await getJson(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    timeout: 20000,
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig }),
  });
  const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
  if (!text) throw new Error('Gemini returned no text');
  return text;
}

module.exports = { generate };
