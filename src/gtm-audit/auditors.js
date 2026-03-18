function runAllAudits(parsedContainer, namingRules) {
  const duplicateAudit = findDuplicateTags(parsedContainer.tags);
  const duplicateFindings = duplicateAudit.findings;
  const cleanupOptimizationFindings = buildCleanupOptimizationFindings(duplicateAudit.cleanupExcludedTags);
  const consentFindings = findMissingConsent(parsedContainer.tags);
  const namingFindings = findNamingViolations(parsedContainer.tags, namingRules);
  const mediaFindings = findMediaDeprecationIssues(parsedContainer.tags);
  const uaDeprecatedFindings = findDeprecatedUaTags(parsedContainer.tags);
  const deprecatedUaTagCount = parsedContainer.tags.filter(isUaTag).length;

  const summary = {
    tagsAnalyzed: parsedContainer.tags.length,
    duplicateTags: duplicateFindings.length,
    tagsWithoutConsent: consentFindings.length,
    namingViolations: namingFindings.length,
    mediaDeprecationFindings: mediaFindings.length,
    deprecatedUaTags: deprecatedUaTagCount,
    cleanupTagsExcluded: duplicateAudit.cleanupExcludedTags.length,
    cleanupOptimizationFindings: cleanupOptimizationFindings.length,
  };

  return {
    summary,
    findings: {
      duplicateTags: duplicateFindings,
      cleanupOptimizations: cleanupOptimizationFindings,
      consent: consentFindings,
      naming: namingFindings,
      mediaDeprecation: mediaFindings,
      uaDeprecated: uaDeprecatedFindings,
    },
  };
}

function findDuplicateTags(tags) {
  const cleanupExcludedTags = [];
  const buckets = new Map();

  for (const tag of tags) {
    if (isCleanupTag(tag)) {
      cleanupExcludedTags.push(tag);
      continue;
    }

    const signal = buildDuplicateSignal(tag);
    if (!buckets.has(signal.key)) {
      buckets.set(signal.key, { signal, tags: [] });
    }
    buckets.get(signal.key).tags.push(tag);
  }

  const findings = [];
  for (const grouped of buckets.values()) {
    const groupedTags = grouped.tags;
    if (groupedTags.length < 2) continue;

    const confidence = grouped.signal.quality === 'strong' ? 'high' : 'possible';
    findings.push({
      type: 'duplicate_tag',
      severity: confidence === 'high' ? 'high' : 'medium',
      confidence,
      duplicateSignal: grouped.signal.description,
      message: `Multiple tags appear to track the same event (${groupedTags.length} tags).`,
      tags: groupedTags.map(asSimpleTag),
      suggestedAction: 'Consolidate to a single canonical tracking tag or document intentional duplication.',
    });
  }

  return {
    findings: findings.sort((a, b) => b.tags.length - a.tags.length),
    cleanupExcludedTags,
  };
}

function buildCleanupOptimizationFindings(cleanupTags) {
  if (!cleanupTags.length) return [];

  const groups = new Map();
  for (const tag of cleanupTags) {
    const triggerKey = (tag.firingTriggerNames || []).slice().sort().join('|') || 'No trigger';
    if (!groups.has(triggerKey)) groups.set(triggerKey, []);
    groups.get(triggerKey).push(tag);
  }

  const findings = [];
  for (const [triggerKey, grouped] of groups.entries()) {
    if (grouped.length < 2) continue;
    findings.push({
      type: 'cleanup_optimization',
      severity: 'low',
      message: `${grouped.length} cleanup tags share the same trigger.`,
      tags: grouped.map(asSimpleTag),
      optimizationHint: `Trigger: ${triggerKey}. Consider combining cleanup logic into one reusable tag template to reduce maintenance overhead.`,
      suggestedAction: 'Consolidate duplicated cleanup logic where possible.',
    });
  }

  if (!findings.length) {
    findings.push({
      type: 'cleanup_info',
      severity: 'low',
      message: `${cleanupTags.length} cleanup tags were excluded from duplicate detection.`,
      tags: cleanupTags.map(asSimpleTag),
      optimizationHint: 'Cleanup tags are intentionally ignored for duplicate-event alerts.',
      suggestedAction: 'No action required unless cleanup logic can be simplified.',
    });
  }

  return findings;
}

function buildDuplicateSignal(tag) {
  const params = toParamMap(tag.parameters);
  const eventNameRaw = firstTruthy(
    params.event_name,
    params.eventname,
    params.event,
    params.ga_event_name,
    params['event_settings.event_name'],
    inferEventFromName(tag.name)
  );

  const trackingIdRaw = firstTruthy(
    params.measurement_id,
    params.send_to,
    params.pixel_id,
    params.conversion_id,
    params.account_id,
    params.property_id,
    params.tracking_id,
    params.tid,
    inferIdFromName(tag.name)
  );

  const triggers = [...tag.firingTriggerNames].sort();
  const triggerSetRaw = triggers.join('|');

  const type = safe(tag.type);
  const eventName = safe(eventNameRaw);
  const trackingId = safe(trackingIdRaw);
  const triggerSet = safe(triggerSetRaw || 'none');

  const knownParts = [eventName, trackingId, triggerSet].filter((part) => part !== 'unknown' && part !== 'none').length;
  const quality = knownParts >= 2 ? 'strong' : 'weak';

  return {
    key: [type, eventName, trackingId, triggerSet].join('::'),
    quality,
    description: buildDuplicateSignalDescription({
      type,
      eventName,
      trackingId,
      triggerSet: triggerSetRaw || 'none',
    }),
  };
}

function findMissingConsent(tags) {
  const findings = [];
  const analyticsExceptionTrigger = 'Match Any Events - Functional Not allowed';
  const mediaExceptionTrigger = 'Match Any Events - Advertising Not allowed';

  for (const tag of tags) {
    if (isSystemTag(tag)) continue;
    if (isCleanupTag(tag)) continue;
    if (isCustomDataLayerPushTag(tag)) continue;
    if (isAllowedGoogleTag(tag)) continue;

    const params = toParamMap(tag.parameters);
    const isAnalyticsTag = isUaTag(tag) || isGa4Tag(tag);
    const isMediaTrackingTag = !isAnalyticsTag && !isCleanupTag(tag) && isMediaTag(tag);
    const expectedExceptionTrigger = isAnalyticsTag
      ? analyticsExceptionTrigger
      : isMediaTrackingTag
        ? mediaExceptionTrigger
        : '';

    const hasExpectedExceptionTrigger = expectedExceptionTrigger
      ? hasTriggerName(tag, expectedExceptionTrigger)
      : false;

    if (expectedExceptionTrigger && !hasExpectedExceptionTrigger) {
      findings.push({
        type: 'missing_exception_trigger',
        severity: 'high',
        message: `Tag is missing required exception trigger: "${expectedExceptionTrigger}".`,
        tag: asSimpleTag(tag),
        expectedExceptionTrigger,
        suggestedAction: `Add "${expectedExceptionTrigger}" as an exception trigger for this tag.`,
      });
    }

    const hasConsentSettings = hasMeaningfulConsentSettings(tag.consentSettings);
    const hasConsentParam = Object.keys(params).some((key) => /consent|_storage|wait_for_update/i.test(key));
    const hasConsentTrigger =
      hasExpectedExceptionTrigger ||
      [...tag.firingTriggerNames, ...tag.blockingTriggerNames].some((name) => /consent/i.test(name));

    if (!isAnalyticsTag && !isMediaTrackingTag && !hasConsentSettings && !hasConsentParam && hasConsentTrigger) {
      findings.push({
        type: 'consent_trigger_only',
        severity: 'medium',
        message: 'Tag relies on consent trigger only and has no explicit consent settings.',
        tag: asSimpleTag(tag),
        suggestedAction: 'Add explicit consent settings/parameters to make consent governance auditable.',
      });
    }

    if (!expectedExceptionTrigger && !hasConsentSettings && !hasConsentParam && !hasConsentTrigger) {
      findings.push({
        type: 'missing_consent',
        severity: 'high',
        message: 'Tag has no detectable consent handling.',
        tag: asSimpleTag(tag),
        suggestedAction: 'Add consent settings or consent-aware trigger logic before this tag can fire.',
      });
    }
  }

  return findings;
}

function hasTriggerName(tag, expectedName) {
  const normalized = normalizeText(expectedName);
  return [...(tag.firingTriggerNames || []), ...(tag.blockingTriggerNames || [])]
    .map(normalizeText)
    .some((name) => name === normalized);
}

function findNamingViolations(tags, namingRulesEnvelope) {
  const rules = namingRulesEnvelope?.rules || {};
  const findings = [];

  for (const tag of tags) {
    if (isUaTag(tag)) continue;
    if (isCustomDataLayerPushTag(tag)) continue;
    if (isAllowedGoogleTag(tag)) continue;

    const violations = [];

    if (Array.isArray(rules.regexPatterns) && rules.regexPatterns.length > 0) {
      const matchesRegex = rules.regexPatterns.some((regex) => regex.test(tag.name));
      // Allow known approved family formats even when doc-regex extraction is imperfect.
      if (!matchesRegex && !matchesKnownFamilyPattern(tag.name)) {
        violations.push('Name does not match the required naming pattern in the standard.');
      }
    }

    for (const requiredPrefix of (rules.mustStartWith || []).filter(isEnforceableRuleToken)) {
      if (!tag.name.startsWith(requiredPrefix)) {
        violations.push(`Name must start with "${requiredPrefix}".`);
      }
    }

    for (const requiredToken of (rules.mustInclude || []).filter(isEnforceableRuleToken)) {
      if (!tag.name.includes(requiredToken)) {
        violations.push(`Name must include "${requiredToken}".`);
      }
    }

    for (const blockedToken of (rules.mustNotInclude || []).filter(isEnforceableRuleToken)) {
      if (tag.name.includes(blockedToken)) {
        violations.push(`Name must not include "${blockedToken}".`);
      }
    }

    if (Array.isArray(rules.allowedPrefixes) && rules.allowedPrefixes.length > 0) {
      const startsWithAllowedPrefix = rules.allowedPrefixes.some((prefix) => tag.name.startsWith(prefix));
      if (!startsWithAllowedPrefix) {
        violations.push(`Name must start with one approved prefix: ${rules.allowedPrefixes.join(', ')}.`);
      }
    }

    if (/\s{2,}/.test(tag.name)) {
      violations.push('Name has repeated spaces.');
    }
    if (tag.name.trim() !== tag.name) violations.push('Name has leading or trailing spaces.');

    if (violations.length > 0) {
      const proposedNameRaw = proposeCompliantName(tag, rules);
      const proposedName = isSameName(tag.name, proposedNameRaw) ? '' : proposedNameRaw;

      // If the only issue is regex mismatch and the suggestion is effectively same,
      // suppress the finding to avoid noisy false positives.
      if (
        violations.length === 1 &&
        violations[0] === 'Name does not match the required naming pattern in the standard.' &&
        isSameName(tag.name, proposedNameRaw)
      ) {
        continue;
      }

      findings.push({
        type: 'naming_violation',
        severity: 'medium',
        message: 'Tag name violates Salesforce naming standard.',
        tag: asSimpleTag(tag),
        violations,
        proposedName,
        suggestedAction: proposedName
          ? `Rename tag to "${proposedName}" or closest approved variant.`
          : 'Rename tag to align with the standard naming rules.',
      });
    }
  }

  return findings;
}

function findMediaDeprecationIssues(tags) {
  const findings = [];
  const now = startOfDay(new Date());

  for (const tag of tags) {
    if (isCleanupTag(tag)) continue;
    if (isUaTag(tag) || isGa4Tag(tag)) continue;
    if (!isMediaTag(tag)) continue;

    const notesAssessment = assessMediaNotes(tag.notes);

    if (notesAssessment.status === 'evergreen') {
      continue;
    }

    if (notesAssessment.status === 'missing_notes') {
      findings.push({
        type: 'media_notes_missing',
        severity: 'medium',
        message: 'Media tag has no notes. Review and add expiry date or mark as evergreen.',
        tag: asSimpleTag(tag),
        notes: '',
        suggestedAction: 'Add notes with either an expiry date or the word "evergreen".',
      });
      continue;
    }

    if (notesAssessment.status === 'date_in_notes' && notesAssessment.expiryDate < now) {
      findings.push({
        type: 'expired_media_tag',
        severity: 'high',
        message: `Media tag expiry date in notes has passed (${toIsoDate(notesAssessment.expiryDate)}).`,
        tag: asSimpleTag(tag),
        expiryDate: toIsoDate(notesAssessment.expiryDate),
        notes: String(tag.notes || '').trim(),
        suggestedAction: 'Disable or remove the expired media tag, or extend with business approval.',
      });
      continue;
    }

    if (notesAssessment.status === 'notes_without_expiry') {
      findings.push({
        type: 'media_notes_review',
        severity: 'medium',
        message: 'Media tag notes exist but do not include an expiry date or "evergreen".',
        tag: asSimpleTag(tag),
        notes: String(tag.notes || '').trim(),
        suggestedAction: 'Update notes with an expiry date (YYYY-MM-DD) or mark as "evergreen".',
      });
    }
  }

  return findings;
}

function findDeprecatedUaTags(tags) {
  const uaTags = tags.filter(isUaTag).map(asSimpleTag);
  if (!uaTags.length) return [];

  return [{
    type: 'deprecated_ua_tags',
    severity: 'high',
    message: `Universal Analytics (UA) tags detected (${uaTags.length}). UA is deprecated.`,
    tags: uaTags,
    suggestedAction: 'Plan migration of these UA tags to GA4 equivalent tracking.',
  }];
}

function isMediaTag(tag) {
  return !isUaTag(tag) &&
    !isGa4Tag(tag) &&
    !isCleanupTag(tag) &&
    !isConsentSettingTag(tag) &&
    !isCustomDataLayerPushTag(tag) &&
    !isAllowedGoogleTag(tag);
}

function isConsentSettingTag(tag) {
  const name = String(tag.name || '').toLowerCase();
  const type = String(tag.type || '').toLowerCase();
  const params = toParamMap(tag.parameters);
  const paramKeys = Object.keys(params).join(' ');

  if (type.includes('consent')) return true;
  if (name.includes('consent mode') || name.includes('consent setting')) return true;
  if (/ad_storage|analytics_storage|ad_user_data|ad_personalization|wait_for_update/.test(paramKeys)) return true;
  return false;
}

function isCustomDataLayerPushTag(tag) {
  const name = String(tag.name || '').trim().toLowerCase();
  const type = String(tag.type || '').toLowerCase();
  if (name.startsWith('custom data layer push')) return true;
  if (name.includes('custom data layer push')) return true;
  if (type.includes('custom') && name.includes('data layer push')) return true;
  return false;
}

function isAllowedGoogleTag(tag) {
  const name = String(tag.name || '').trim();
  return /^Google Tag\s-\s[A-Za-z0-9_-]+$/i.test(name);
}

function isCleanupTag(tag) {
  const haystack = [tag.name, tag.type, ...tag.parameters.map((p) => `${p.key}:${p.value}`)]
    .join(' ')
    .toLowerCase();

  const cleanupKeywords = [
    'cleanup',
    'clean up',
    'reset',
    'clear',
    'teardown',
    'remove',
    'purge',
    'dedupe',
    'de-dup',
    'kill',
    'unset',
  ];

  if (cleanupKeywords.some((keyword) => haystack.includes(keyword))) return true;
  if (tag.type === 'html' && /localstorage|sessionstorage|cookie/.test(haystack) && /remove|clear|reset/.test(haystack)) {
    return true;
  }

  return false;
}

function isUaTag(tag) {
  const name = String(tag.name || '').toLowerCase();
  const type = String(tag.type || '').toLowerCase();
  const params = toParamMap(tag.parameters);
  const trackingId = String(params.tracking_id || params.tid || '').toUpperCase();

  if (type === 'ua' || type.includes('universal')) return true;
  if (trackingId.startsWith('UA-')) return true;
  if (/\bua\b/.test(name) || name.includes('universal analytics')) return true;
  return false;
}

function isGa4Tag(tag) {
  const name = String(tag.name || '').toLowerCase();
  const type = String(tag.type || '').toLowerCase();
  const params = toParamMap(tag.parameters);
  const measurementId = String(params.measurement_id || params.send_to || '').toUpperCase();

  if (name.includes('ga4') || name.includes('google analytics 4')) return true;
  if (type.includes('ga4') || type === 'gaawe' || type === 'gaawc') return true;
  if (/^G-[A-Z0-9]+/.test(measurementId)) return true;
  return false;
}

function hasMeaningfulConsentSettings(consentSettings) {
  if (!consentSettings || typeof consentSettings !== 'object') return false;

  const serialized = JSON.stringify(consentSettings).toLowerCase();
  if (!serialized || serialized === '{}') return false;

  // Only treat consent settings as valid when concrete consent markers are present.
  return [
    'consent',
    'ad_storage',
    'analytics_storage',
    'ad_user_data',
    'ad_personalization',
    'granted',
    'denied',
    'wait_for_update',
  ].some((token) => serialized.includes(token));
}

function extractExpiryDate(tag) {
  const paramMap = toParamMap(tag.parameters);
  const candidates = [
    tag.name,
    tag.notes,
    paramMap.expiry,
    paramMap.expiration,
    paramMap.expiry_date,
    paramMap.end_date,
    paramMap.sunset_date,
    paramMap.deprecation_date,
  ].filter(Boolean);

  for (const candidate of candidates) {
    const parsed = parseDateString(String(candidate));
    if (parsed) return parsed;
  }

  return null;
}

function assessMediaNotes(notesValue) {
  const notes = String(notesValue || '').trim();
  if (!notes) {
    return { status: 'missing_notes' };
  }

  if (/\bevergreen\b/i.test(notes)) {
    return { status: 'evergreen' };
  }

  const expiryDate = parseDateString(notes);
  if (expiryDate) {
    return { status: 'date_in_notes', expiryDate };
  }

  return { status: 'notes_without_expiry' };
}

function parseDateString(input) {
  const isoMatch = input.match(/\b(20\d{2})[-/](0?[1-9]|1[0-2])[-/](0?[1-9]|[12]\d|3[01])\b/);
  if (isoMatch) {
    return new Date(`${isoMatch[1]}-${pad2(isoMatch[2])}-${pad2(isoMatch[3])}T00:00:00Z`);
  }

  const usMatch = input.match(/\b(0?[1-9]|1[0-2])[/-](0?[1-9]|[12]\d|3[01])[/-](20\d{2})\b/);
  if (usMatch) {
    return new Date(`${usMatch[3]}-${pad2(usMatch[1])}-${pad2(usMatch[2])}T00:00:00Z`);
  }

  return null;
}

function toParamMap(parameters) {
  const map = {};
  for (const param of parameters || []) {
    map[String(param.key || '').toLowerCase()] = String(param.value || '').trim();
  }
  return map;
}

function asSimpleTag(tag) {
  return {
    id: tag.id,
    name: tag.name,
    type: tag.type,
    firingTriggers: tag.firingTriggerNames,
  };
}

function proposeCompliantName(tag, rules) {
  const rawTokens = tokenizeName(tag.name);
  const family = detectNamingFamily(tag.name, rawTokens) || deriveFallbackFamily(rules);

  const detailTokens = rawTokens
    .filter((token) => !isFamilyToken(token))
    .filter((token) => !['tag', 'pixel', 'ua', 'gtm', 'html', 'conversion', 'remarketing'].includes(token))
    .slice(0, 5);

  if (!detailTokens.length) {
    const fallbackEvent = inferEventFromName(tag.name) || 'Event';
    detailTokens.push(fallbackEvent);
  }

  const descriptor = detailTokens.map(toDisplayToken).join(' ');
  if (!family) return descriptor || '';
  return `${family} - ${descriptor}`.replace(/\s{2,}/g, ' ').trim();
}

function detectPlatform(tokens) {
  const set = new Set(tokens);
  if (set.has('meta') || set.has('facebook') || set.has('fb')) return 'meta';
  if (set.has('google') || set.has('ga4') || set.has('adwords')) return 'google';
  if (set.has('tiktok') || set.has('ttq')) return 'tiktok';
  if (set.has('linkedin') || set.has('li')) return 'linkedin';
  if (set.has('snap') || set.has('snapchat')) return 'snapchat';
  return '';
}

function detectNamingFamily(name, tokens) {
  const lowerName = String(name || '').toLowerCase();
  if (lowerName.includes('floodlight')) return 'Floodlight';
  if (lowerName.includes('google ads') && lowerName.includes('remarketing')) return 'Google Ads Remarketing';
  if (lowerName.includes('google ads') && lowerName.includes('conversion')) return 'Google Ads Conversion';
  if (lowerName.includes('consent mode')) return 'Consent Mode';
  if (lowerName.includes('ga4')) return 'GA4';
  if (lowerName.includes('linkedin')) return 'LinkedIn';
  if (lowerName.includes('sprig')) return 'Sprig';
  if (lowerName.includes('html')) return 'HTML';

  const platform = detectPlatform(tokens);
  if (platform === 'google') return 'Google Ads Conversion';
  if (platform === 'linkedin') return 'LinkedIn';
  return '';
}

function deriveFallbackFamily(rules) {
  const candidates = [...(rules.mustStartWith || []), ...(rules.allowedPrefixes || [])];
  const token = candidates.find((value) => typeof value === 'string' && value.trim().length > 1);
  if (!token) return '';
  return toDisplayToken(token);
}

function tokenizeName(name) {
  return String(name || '')
    .split(/[^A-Za-z0-9]+/)
    .map((token) => token.trim().toLowerCase())
    .filter(Boolean);
}

function isFamilyToken(token) {
  return [
    'floodlight',
    'ga4',
    'event',
    'consent',
    'mode',
    'google',
    'ads',
    'linkedin',
    'sprig',
    'html',
    'remarketing',
    'conversion',
    'meta',
    'facebook',
  ].includes(token);
}

function toDisplayToken(token) {
  if (!token) return '';
  const upperTokens = new Set(['ga4', 'sfdc', 'csg', 'awtt', 'kr', 'ca', 'glm', 'url', 'conv']);
  const lower = String(token).toLowerCase();
  if (upperTokens.has(lower)) return lower.toUpperCase();
  if (/^[a-z]{1,3}$/.test(lower)) return lower.toUpperCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

function matchesKnownFamilyPattern(name) {
  const trimmed = String(name || '').trim();
  if (!trimmed) return false;

  const patterns = [
    /^Floodlight\s-\s.+$/i,
    /^GA4\s-\s.+$/i,
    /^GA4[._ ]?Event\s-\s.+$/i,
    /^Google Ads Conversion\s-\s.+$/i,
    /^Google Ads Remarketing\s-\s.+$/i,
    /^LinkedIn\s-\s.+$/i,
    /^Sprig\s-\s.+$/i,
    /^HTML\s-\s.+$/i,
    /^Consent Mode\s-\s.+$/i,
    /^UA\s-\s.+$/i,
  ];
  return patterns.some((pattern) => pattern.test(trimmed));
}

function isSameName(a, b) {
  const normalize = (value) => String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
  return normalize(a) && normalize(a) === normalize(b);
}

function isEnforceableRuleToken(token) {
  if (!token || typeof token !== 'string') return false;
  const trimmed = token.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  return /^[A-Za-z0-9_.-]+$/.test(trimmed);
}

function inferEventFromName(name) {
  const match = String(name).match(/\b(view|click|submit|purchase|lead|start|complete)\b/i);
  return match ? match[1].toLowerCase() : '';
}

function inferIdFromName(name) {
  const match = String(name).match(/\b[A-Z0-9]{6,}\b/);
  return match ? match[0] : '';
}

function safe(value) {
  return value && String(value).trim() ? String(value).trim().toLowerCase() : 'unknown';
}

function normalizeText(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function buildDuplicateSignalDescription(signal) {
  const parts = [];
  parts.push(`Type: ${friendlyValue(signal.type)}`);
  parts.push(`Event: ${friendlyValue(signal.eventName)}`);
  parts.push(`ID: ${friendlyValue(signal.trackingId)}`);
  parts.push(`Triggers: ${friendlyValue(signal.triggerSet)}`);
  return parts.join(' | ');
}

function friendlyValue(value) {
  if (!value || value === 'unknown') return 'not detected';
  if (value === 'none' || value === 'no_trigger') return 'none';
  return value;
}

function firstTruthy(...values) {
  for (const value of values) {
    if (value && String(value).trim()) return String(value).trim();
  }
  return '';
}

function isSystemTag(tag) {
  const name = String(tag.name || '').toLowerCase();
  const type = String(tag.type || '').toLowerCase();
  return (
    type.includes('html') && name.includes('debug')
  ) || type.includes('consent') || name.includes('preview mode');
}

function toIsoDate(date) {
  return date.toISOString().slice(0, 10);
}

function startOfDay(date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

module.exports = {
  runAllAudits,
};
