const DEFAULT_NAMING_DOC_URL = 'https://docs.google.com/document/d/1QKrjWmRCHv7LU8J1V0cE0tobHsJA6ShvD8CjP_RDmdY/edit?tab=t.0';

async function loadNamingRules(gdocUrl = DEFAULT_NAMING_DOC_URL) {
  const docId = extractDocId(gdocUrl);
  if (!docId) {
    throw new Error('Invalid Google Doc URL. Please provide a valid public Google Doc link.');
  }

  const exportUrl = `https://docs.google.com/document/d/${docId}/export?format=txt`;
  const response = await fetch(exportUrl);
  if (!response.ok) {
    throw new Error(`Unable to fetch naming doc (HTTP ${response.status}). Ensure the Google Doc is public.`);
  }

  const text = await response.text();
  const rules = parseRulesFromText(text);

  return {
    sourceUrl: gdocUrl,
    exportUrl,
    rules,
    parserConfidence: scoreParserConfidence(rules),
  };
}

function extractDocId(url) {
  const match = String(url).match(/\/document\/d\/([a-zA-Z0-9_-]+)/);
  return match ? match[1] : null;
}

function parseRulesFromText(text) {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const regexPatterns = [];
  const mustInclude = new Set();
  const mustStartWith = new Set();
  const mustNotInclude = new Set();
  const allowedPrefixes = new Set();
  const hints = [];

  for (const line of lines) {
    const lower = line.toLowerCase();

    const regexMatch = line.match(/\/(.+)\/([gimsuy]*)/);
    if (regexMatch) {
      try {
        regexPatterns.push(new RegExp(regexMatch[1], regexMatch[2]));
      } catch (err) {
        hints.push(`Could not parse regex from line: ${line}`);
      }
    }

    collectQuotedPhrases(line, /must include/gi, mustInclude, 'token');
    collectQuotedPhrases(line, /must start with/gi, mustStartWith, 'prefix');
    collectQuotedPhrases(line, /(must not include|should not include|do not include)/gi, mustNotInclude, 'token');

    if (lower.includes('prefix') && (lower.includes(':') || lower.includes('include'))) {
      const extracted = line
        .replace(/.*prefix(?:es)?/i, '')
        .split(/[,:/|]/)
        .map((piece) => piece.trim().replace(/^[-*]\s*/, ''))
        .filter((piece) => piece && /^[A-Za-z0-9_-]{2,}$/.test(piece));

      for (const prefix of extracted) {
        allowedPrefixes.add(prefix);
      }
    }
  }

  return {
    rawText: text,
    regexPatterns,
    mustInclude: [...mustInclude],
    mustStartWith: [...mustStartWith],
    mustNotInclude: [...mustNotInclude],
    allowedPrefixes: [...allowedPrefixes],
    hints,
  };
}

function collectQuotedPhrases(line, phraseRegex, targetSet, mode = 'token') {
  if (!phraseRegex.test(line)) return;
  const quoteRegex = /["'`“”]([^"'`“”]{2,})["'`“”]/g;
  let match;
  while ((match = quoteRegex.exec(line)) !== null) {
    const raw = match[1].trim();
    const normalized = normalizeRuleToken(raw, mode);
    if (normalized) targetSet.add(normalized);
  }
}

function normalizeRuleToken(value, mode) {
  if (!value) return '';

  // Ignore descriptive phrases ("paper trail", "as needed", etc.) that are not naming tokens.
  if (/\s/.test(value)) return '';
  if (value.length < 2 || value.length > 40) return '';

  if (mode === 'prefix') {
    return /^[A-Za-z0-9_-]+$/.test(value) ? value : '';
  }

  return /^[A-Za-z0-9_.-]+$/.test(value) ? value : '';
}

function scoreParserConfidence(rules) {
  let score = 0;
  if (rules.regexPatterns.length > 0) score += 45;
  if (rules.mustStartWith.length > 0) score += 20;
  if (rules.mustInclude.length > 0) score += 15;
  if (rules.allowedPrefixes.length > 0) score += 10;
  if (rules.mustNotInclude.length > 0) score += 10;

  return {
    score,
    level: score >= 70 ? 'high' : score >= 40 ? 'medium' : 'low',
  };
}

module.exports = {
  DEFAULT_NAMING_DOC_URL,
  loadNamingRules,
};
