const SPOONACULAR_BASE = 'https://api.spoonacular.com';
const PLACEHOLDER_KEY = 'your_spoonacular_api_key_here';

const ALLOWED_SORTS = new Set([
  'popularity',
  'healthiness',
  'time',
  'max-used-ingredients',
  'min-missing-ingredients',
  'calories',
  'random'
]);

/**
 * Clamp an integer query parameter to a safe inclusive range.
 */
function parseClampedInt(value, fallback, min, max) {
  if (value === undefined || value === null || value === '') {
    return fallback;
  }
  const parsed = Number.parseInt(String(value), 10);
  if (Number.isNaN(parsed)) {
    return fallback;
  }
  return Math.min(Math.max(parsed, min), max);
}

/**
 * Return a trimmed string value or empty string for non-string inputs.
 */
function cleanString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Build the target Spoonacular URL for the requested action, or return a validation error.
 */
function buildSpoonacularRequest(query = {}) {
  const action = cleanString(query.action) || 'search';

  if (action === 'detail') {
    const id = cleanString(query.id);
    if (!/^\d+$/.test(id)) {
      return { status: 400, error: 'A valid numeric recipe id is required.' };
    }
    const params = new URLSearchParams({ includeNutrition: 'false' });
    return {
      url: `${SPOONACULAR_BASE}/recipes/${id}/information?${params.toString()}`
    };
  }

  if (action === 'random') {
    const number = parseClampedInt(query.number, 6, 1, 12);
    const params = new URLSearchParams({ number: String(number) });
    const tags = cleanString(query.tags).toLowerCase();
    if (tags) {
      params.set('include-tags', tags);
    }
    return {
      url: `${SPOONACULAR_BASE}/recipes/random?${params.toString()}`
    };
  }

  if (action === 'search') {
    const number = parseClampedInt(query.number, 12, 1, 24);
    const offset = parseClampedInt(query.offset, 0, 0, 900);

    const params = new URLSearchParams({
      addRecipeInformation: 'true',
      fillIngredients: 'true',
      instructionsRequired: 'true',
      number: String(number),
      offset: String(offset)
    });

    const passthroughFields = [
      'query',
      'includeIngredients',
      'diet',
      'cuisine',
      'intolerances'
    ];

    for (const field of passthroughFields) {
      const val = cleanString(query[field]);
      if (val) {
        params.set(field, val);
      }
    }

    const maxReadyTime = cleanString(query.maxReadyTime);
    if (maxReadyTime && /^\d+$/.test(maxReadyTime)) {
      const clampedTime = parseClampedInt(maxReadyTime, 60, 5, 300);
      params.set('maxReadyTime', String(clampedTime));
    }

    const sort = cleanString(query.sort);
    if (sort && ALLOWED_SORTS.has(sort)) {
      params.set('sort', sort);
    }

    return {
      url: `${SPOONACULAR_BASE}/recipes/complexSearch?${params.toString()}`
    };
  }

  return {
    status: 400,
    error: 'Unsupported action. Expected search, detail, or random.'
  };
}

/**
 * Map upstream Spoonacular HTTP failures into safe client responses.
 */
function mapUpstreamError(status, upstreamMessage) {
  if (status === 401 || status === 403) {
    return {
      status: 502,
      error: 'Spoonacular API authentication failed. Verify SPOONACULAR_API_KEY on the server.'
    };
  }
  if (status === 402) {
    return {
      status: 402,
      error: 'Spoonacular daily API quota exceeded. Please try again later.'
    };
  }
  if (status === 429) {
    return {
      status: 429,
      error: 'Rate limit reached on Spoonacular API. Please wait a moment and retry.'
    };
  }
  if (status === 404) {
    return { status: 404, error: 'Recipe not found.' };
  }
  return {
    status: status >= 400 && status < 500 ? status : 502,
    error: upstreamMessage || 'Unable to fetch recipes from Spoonacular.'
  };
}

/**
 * Vercel serverless handler that proxies recipe requests to Spoonacular without exposing the API key.
 */
module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed. Use GET.' });
  }

  const apiKey = cleanString(process.env.SPOONACULAR_API_KEY);
  if (!apiKey || apiKey === PLACEHOLDER_KEY) {
    return res.status(500).json({
      error: 'Server configuration error: SPOONACULAR_API_KEY is not set.'
    });
  }

  const target = buildSpoonacularRequest(req.query);
  if (target.error) {
    return res.status(target.status).json({ error: target.error });
  }

  try {
    const upstreamResponse = await fetch(target.url, {
      method: 'GET',
      headers: {
        'x-api-key': apiKey,
        Accept: 'application/json'
      }
    });

    const data = await upstreamResponse.json().catch(() => null);

    if (!upstreamResponse.ok) {
      const mapped = mapUpstreamError(upstreamResponse.status, data && data.message);
      res.setHeader('Cache-Control', 'no-store');
      return res.status(mapped.status).json({ error: mapped.error });
    }

    res.setHeader('Cache-Control', 'public, s-maxage=120, stale-while-revalidate=300');
    return res.status(200).json(data);
  } catch (_err) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(502).json({
      error: 'Network error while connecting to the Spoonacular service.'
    });
  }
};
