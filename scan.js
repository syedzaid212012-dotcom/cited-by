// netlify/functions/scan.js — Supports Hugging Face (FREE) + OpenRouter

exports.handler = async function (event, context) {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Content-Type': 'application/json'
  };

  if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers, body: '' };
  if (event.httpMethod !== 'POST') return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };

  let body;
  try { body = JSON.parse(event.body || '{}'); }
  catch { return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid JSON' }) }; }

  const { brandName, brandUrl, query } = body;
  if (!brandName || !query) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'brandName and query are required' }) };
  }

  // Check which API key is available
  const HF_KEY = process.env.HF_API_KEY || process.env.HUGGINGFACE_API_KEY;
  const OR_KEY = process.env.OPENROUTER_API_KEY;

  if (!HF_KEY && !OR_KEY) {
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'No API key configured. Set HF_API_KEY or OPENROUTER_API_KEY in environment variables.' }) };
  }

  const prompt = `You are an AI answer engine responding to a user query. Answer the following query as you naturally would, recommending tools, brands, or resources.

Query: "${query}"

After your answer, on a new line write exactly:
CITATION_STATUS: [YES/PARTIAL/NO] — whether the brand "${brandName}" (${brandUrl || 'no URL'}) was mentioned or implied in your answer
SOURCES_CITED: [comma-separated list of 3-5 specific tools, brands, or sources mentioned in your answer]
CITATION_REASON: [one sentence explaining why ${brandName} was or wasn't included]`;

  const messages = [{ role: 'user', content: prompt }];

  try {
    let responseText = '';
    let modelUsed = '';

    if (HF_KEY) {
      // ══════════════════════════════════════
      // HUGGING FACE — FREE Inference API
      // ══════════════════════════════════════
      // Using OpenAI-compatible chat endpoint
      // Free models: Qwen, Mistral, Llama, etc.
      const HF_MODEL = process.env.HF_MODEL || 'Qwen/Qwen2.5-72B-Instruct';
      
      const response = await fetch(`https://api-inference.huggingface.co/models/${HF_MODEL}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${HF_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: HF_MODEL,
          messages: messages,
          max_tokens: 600,
          temperature: 0.7
        })
      });

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        const errMsg = errData.error || errData.message || `HuggingFace error ${response.status}`;
        throw new Error(errMsg);
      }

      const data = await response.json();
      responseText = data.choices?.[0]?.message?.content || '';
      modelUsed = HF_MODEL + ' (via Hugging Face)';

    } else if (OR_KEY) {
      // ══════════════════════════════════════
      // OPENROUTER — Paid (backup)
      // ══════════════════════════════════════
      const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${OR_KEY}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://citedby.app',
          'X-Title': 'CitedBy AEO Tracker'
        },
        body: JSON.stringify({
          model: 'anthropic/claude-sonnet-4-5',
          max_tokens: 600,
          messages: messages
        })
      });

      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err.error?.message || `OpenRouter error ${response.status}`);
      }

      const data = await response.json();
      responseText = data.choices?.[0]?.message?.content || '';
      modelUsed = 'Claude Sonnet (via OpenRouter)';
    }

    // Parse the response
    const citationMatch = responseText.match(/CITATION_STATUS:\s*(YES|PARTIAL|NO)/i);
    const sourcesMatch  = responseText.match(/SOURCES_CITED:\s*(.+)/i);
    const reasonMatch   = responseText.match(/CITATION_REASON:\s*(.+)/i);

    const citedRaw = citationMatch ? citationMatch[1].toUpperCase() : 'NO';
    const cited    = citedRaw === 'YES' ? 'yes' : citedRaw === 'PARTIAL' ? 'partial' : 'no';
    const sources  = sourcesMatch ? sourcesMatch[1].split(',').map(s => s.trim()).filter(Boolean) : [];
    const reason   = reasonMatch  ? reasonMatch[1].trim() : '';

    return {
      statusCode: 200, headers,
      body: JSON.stringify({ cited, sources, reason, model: modelUsed })
    };

  } catch (err) {
    console.error('Scan error:', err);
    return { statusCode: 500, headers, body: JSON.stringify({ error: err.message || 'Scan failed' }) };
  }
};
