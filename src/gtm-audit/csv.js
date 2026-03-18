function findingsToCsv(results) {
  const rows = [];
  rows.push([
    'category',
    'severity',
    'type',
    'tagId',
    'tagName',
    'tagType',
    'message',
    'details',
    'suggestedAction',
  ]);

  for (const finding of results.findings.duplicateTags || []) {
    for (const tag of finding.tags || []) {
      rows.push([
        'duplicateTags',
        finding.severity,
        finding.type,
        tag.id || '',
        tag.name || '',
        tag.type || '',
        finding.message || '',
        `signal=${finding.duplicateSignal || ''};confidence=${finding.confidence || ''}`,
        finding.suggestedAction || '',
      ]);
    }
  }

  for (const finding of results.findings.cleanupOptimizations || []) {
    for (const tag of finding.tags || []) {
      rows.push([
        'cleanupOptimizations',
        finding.severity,
        finding.type,
        tag.id || '',
        tag.name || '',
        tag.type || '',
        finding.message || '',
        finding.optimizationHint || '',
        finding.suggestedAction || '',
      ]);
    }
  }

  for (const finding of results.findings.consent || []) {
    rows.push([
      'consent',
      finding.severity,
      finding.type,
      finding.tag?.id || '',
      finding.tag?.name || '',
      finding.tag?.type || '',
      finding.message || '',
      '',
      finding.suggestedAction || '',
    ]);
  }

  for (const finding of results.findings.naming || []) {
    rows.push([
      'naming',
      finding.severity,
      finding.type,
      finding.tag?.id || '',
      finding.tag?.name || '',
      finding.tag?.type || '',
      finding.message || '',
      `${(finding.violations || []).join(' | ')}${finding.proposedName ? ` | suggestedName=${finding.proposedName}` : ''}`,
      finding.suggestedAction || '',
    ]);
  }

  for (const finding of results.findings.mediaDeprecation || []) {
    rows.push([
      'mediaDeprecation',
      finding.severity,
      finding.type,
      finding.tag?.id || '',
      finding.tag?.name || '',
      finding.tag?.type || '',
      finding.message || '',
      finding.expiryDate || '',
      finding.suggestedAction || '',
    ]);
  }

  for (const finding of results.findings.uaDeprecated || []) {
    if (Array.isArray(finding.tags) && finding.tags.length) {
      for (const tag of finding.tags) {
        rows.push([
          'uaDeprecated',
          finding.severity,
          finding.type,
          tag.id || '',
          tag.name || '',
          tag.type || '',
          finding.message || '',
          '',
          finding.suggestedAction || '',
        ]);
      }
      continue;
    }

    rows.push([
      'uaDeprecated',
      finding.severity,
      finding.type,
      finding.tag?.id || '',
      finding.tag?.name || '',
      finding.tag?.type || '',
      finding.message || '',
      '',
      finding.suggestedAction || '',
    ]);
  }

  return rows.map((row) => row.map(escapeCsvCell).join(',')).join('\n');
}

function escapeCsvCell(value) {
  const text = String(value ?? '');
  if (/[",\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

module.exports = {
  findingsToCsv,
};
