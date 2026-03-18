const DEFAULT_DOC_URL = 'https://docs.google.com/document/d/1QKrjWmRCHv7LU8J1V0cE0tobHsJA6ShvD8CjP_RDmdY/edit?tab=t.0';

const fileInput = document.getElementById('containerFile');
const runAuditButton = document.getElementById('runAudit');
const expandAllButton = document.getElementById('expandAll');
const collapseAllButton = document.getElementById('collapseAll');
const downloadJsonButton = document.getElementById('downloadJson');
const downloadCsvButton = document.getElementById('downloadCsv');
const statusEl = document.getElementById('status');
const summaryEl = document.getElementById('summary');
const findingsEl = document.getElementById('findings');

let latestReport = null;

runAuditButton.addEventListener('click', runAudit);
expandAllButton.addEventListener('click', () => setAllSectionsExpanded(true));
collapseAllButton.addEventListener('click', () => setAllSectionsExpanded(false));
downloadJsonButton.addEventListener('click', downloadJson);
downloadCsvButton.addEventListener('click', downloadCsv);

async function runAudit() {
  const file = fileInput.files[0];
  const namingDocUrl = DEFAULT_DOC_URL;

  if (!file) {
    setStatus('Please upload a GTM container JSON file.');
    return;
  }

  const formData = new FormData();
  formData.append('containerFile', file);
  formData.append('namingDocUrl', namingDocUrl);

  setStatus('Running audit...');
  runAuditButton.disabled = true;
  downloadJsonButton.disabled = true;
  downloadCsvButton.disabled = true;

  try {
    const response = await fetch('/api/audit', {
      method: 'POST',
      body: formData,
    });

    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || 'Audit failed.');
    }

    latestReport = data;
    renderSummary(data.summary);
    renderFindings(data.findings);
    downloadJsonButton.disabled = false;
    downloadCsvButton.disabled = false;
    setStatus(`Audit complete. ${data.summary.tagsAnalyzed} tags analyzed.`);
  } catch (err) {
    setStatus(`Error: ${err.message}`);
  } finally {
    runAuditButton.disabled = false;
  }
}

function renderSummary(summary) {
  summaryEl.innerHTML = '';
  const items = [
    ['Tags analyzed', summary.tagsAnalyzed],
    ['Duplicate findings', summary.duplicateTags],
    ['Cleanup Tags', summary.cleanupTagsExcluded || 0],
    ['No-consent findings', summary.tagsWithoutConsent],
    ['Naming violations', summary.namingViolations],
    ['Media expiry findings', summary.mediaDeprecationFindings],
    ['Deprecated UA Tags', summary.deprecatedUaTags || 0],
  ];

  for (const [label, value] of items) {
    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = `<div class="summary-label">${escapeHtml(label)}</div><div class="value">${escapeHtml(value)}</div>`;
    summaryEl.appendChild(card);
  }
}

function renderFindings(findings) {
  findingsEl.innerHTML = '';
  const sections = [
    { title: 'Duplicate Tags', items: findings.duplicateTags || [] },
    { title: 'Cleanup Tag Optimizations', items: findings.cleanupOptimizations || [] },
    { title: 'Consent Handling Gaps', items: findings.consent || [] },
    { title: 'Naming Violations', items: findings.naming || [] },
    { title: 'Media Deprecation', items: findings.mediaDeprecation || [] },
    { title: 'Deprecated UA Tags', items: findings.uaDeprecated || [] },
  ];

  for (const sectionConfig of sections) {
    const title = sectionConfig.title;
    const list = sectionConfig.items;
    const displayCount = title === 'Deprecated UA Tags' ? getDeprecatedUaTagCount(list) : list.length;

    const section = document.createElement('details');
    section.className = 'section collapsible';
    section.open = false;
    section.innerHTML = `<summary>${title} (${displayCount})</summary>`;

    if (!list.length) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'No findings.';
      section.appendChild(empty);
    }

    if (title === 'Consent Handling Gaps') {
      renderConsentSubsections(section, list);
    } else if (title === 'Media Deprecation') {
      renderMediaSubsections(section, list);
    } else {
      for (const finding of list) {
        section.appendChild(buildFindingCard(finding));
      }
    }

    findingsEl.appendChild(section);
  }
}

function renderMediaSubsections(section, findings) {
  const groups = [
    { title: 'Expired Media Tags', types: ['expired_media_tag'] },
    {
      title: 'Missing Notes',
      types: ['media_notes_missing'],
      intro: 'Media tag has no notes. Review and add expiry date or mark as evergreen.',
      compactCards: true,
    },
    {
      title: 'Notes Need Review',
      types: ['media_notes_review'],
      intro: 'Media tag notes exist but do not include an expiry date or "evergreen".',
      compactCards: true,
    },
  ];

  const seen = new Set();
  for (const group of groups) {
    const items = findings.filter((finding) => group.types.includes(finding.type));
    items.forEach((item) => seen.add(item));
    const subgroup = document.createElement('details');
    subgroup.className = 'consent-subgroup collapsible-sub';
    subgroup.open = false;
    subgroup.innerHTML = `<summary>${escapeHtml(group.title)} (${items.length})</summary>`;
    if (group.intro) {
      const intro = document.createElement('div');
      intro.className = 'group-intro';
      intro.textContent = group.intro;
      subgroup.appendChild(intro);
    }
    if (!items.length) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'No findings.';
      subgroup.appendChild(empty);
    } else {
      for (const finding of items) {
        subgroup.appendChild(buildFindingCard(finding, { compactMediaCard: Boolean(group.compactCards) }));
      }
    }
    section.appendChild(subgroup);
  }

  const other = findings.filter((finding) => !seen.has(finding));
  if (other.length) {
    const subgroup = document.createElement('details');
    subgroup.className = 'consent-subgroup collapsible-sub';
    subgroup.open = false;
    subgroup.innerHTML = `<summary>Other Media Findings (${other.length})</summary>`;
    for (const finding of other) {
      subgroup.appendChild(buildFindingCard(finding));
    }
    section.appendChild(subgroup);
  }
}

function renderConsentSubsections(section, findings) {
  const functionalName = 'Match Any Events - Functional Not allowed';
  const advertisingName = 'Match Any Events - Advertising Not allowed';

  const functional = findings.filter((finding) => normalizeText(finding.expectedExceptionTrigger) === normalizeText(functionalName));
  const advertising = findings.filter((finding) => normalizeText(finding.expectedExceptionTrigger) === normalizeText(advertisingName));
  const other = findings.filter((finding) => !finding.expectedExceptionTrigger);

  const groups = [
    { title: functionalName, items: functional },
    { title: advertisingName, items: advertising },
  ];

  for (const group of groups) {
    const subgroup = document.createElement('details');
    subgroup.className = 'consent-subgroup collapsible-sub';
    subgroup.open = false;
    subgroup.innerHTML = `<summary>${escapeHtml(group.title)} (${group.items.length})</summary>`;
    if (!group.items.length) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'No findings.';
      subgroup.appendChild(empty);
    } else {
      for (const finding of group.items) {
        subgroup.appendChild(buildFindingCard(finding, { compactConsentCard: true }));
      }
    }
    section.appendChild(subgroup);
  }

  if (other.length) {
    const subgroup = document.createElement('details');
    subgroup.className = 'consent-subgroup collapsible-sub';
    subgroup.open = false;
    subgroup.innerHTML = `<summary>Other Consent Gaps (${other.length})</summary>`;
    for (const finding of other) {
      subgroup.appendChild(buildFindingCard(finding, { compactConsentCard: false }));
    }
    section.appendChild(subgroup);
  }
}

function buildFindingCard(finding, options = {}) {
  const compactConsentCard = Boolean(options.compactConsentCard);
  const compactMediaCard = Boolean(options.compactMediaCard);
  const block = document.createElement('div');
  block.className = `finding severity-${finding.severity || 'low'}`;
  const detailsHtml = renderDetail(finding);
  const action = finding.suggestedAction || 'N/A';
  const isCompact = compactConsentCard || compactMediaCard;
  const title = isCompact
    ? escapeHtml(finding.tag?.name || finding.message || finding.type)
    : escapeHtml(finding.message || finding.type);
  block.innerHTML = `
    <div class="finding-title">${title}</div>
    <div class="finding-row"><div class="finding-label">Severity</div><div class="finding-value"><span class="severity-badge severity-${finding.severity || 'low'}">${escapeHtml(finding.severity || 'unknown')}</span></div></div>
    ${isCompact ? '' : `<div class="finding-row"><div class="finding-label">Tag(s)</div><div class="finding-value">${escapeHtml(renderTagMeta(finding)) || '-'}</div></div>`}
    ${(compactConsentCard && !compactMediaCard) ? '' : (detailsHtml ? `<div class="finding-row"><div class="finding-label">Details</div><div class="finding-value">${detailsHtml}</div></div>` : '')}
    <div class="finding-row"><div class="finding-label">Action</div><div class="finding-value">${escapeHtml(action)}</div></div>
  `;
  return block;
}

function renderTagMeta(finding) {
  if (finding.type === 'deprecated_ua_tags' && finding.tags && finding.tags.length) {
    return `UA tags (${finding.tags.length})`;
  }
  if (finding.tag) return `Tag: ${finding.tag.name}`;
  if (finding.tags && finding.tags.length) {
    return `Tags: ${finding.tags.map((tag) => tag.name).join(', ')}`;
  }
  return '';
}

function renderDetail(finding) {
  if (finding.type === 'deprecated_ua_tags' && Array.isArray(finding.tags) && finding.tags.length) {
    return renderTagList(finding.tags);
  }
  if (finding.optimizationHint) {
    return escapeHtml(finding.optimizationHint);
  }
  if (finding.expiryDate && finding.notes) {
    return `Expiry Date: ${escapeHtml(finding.expiryDate)} | Notes: ${escapeHtml(finding.notes)}`;
  }
  if (finding.proposedName) {
    return `Issue: ${escapeHtml(finding.violations.join(' | '))} | Suggested name: ${escapeHtml(finding.proposedName)}`;
  }
  if (Array.isArray(finding.violations) && finding.violations.length) {
    return `Violations: ${escapeHtml(finding.violations.join(' | '))}`;
  }
  if (finding.expiryDate) {
    return `Expiry Date: ${escapeHtml(finding.expiryDate)}`;
  }
  if (finding.notes) {
    return `Notes: ${escapeHtml(finding.notes)}`;
  }
  if (finding.duplicateSignal) {
    return `Detected duplicate signal: ${escapeHtml(finding.duplicateSignal)}`;
  }
  return '';
}

function downloadJson() {
  if (!latestReport) return;
  const blob = new Blob([JSON.stringify(latestReport, null, 2)], { type: 'application/json' });
  triggerDownload(blob, 'gtm-audit-report.json');
}

async function downloadCsv() {
  const file = fileInput.files[0];
  const namingDocUrl = DEFAULT_DOC_URL;
  if (!file) return;

  const formData = new FormData();
  formData.append('containerFile', file);
  formData.append('namingDocUrl', namingDocUrl);

  try {
    const response = await fetch('/api/audit/csv', {
      method: 'POST',
      body: formData,
    });
    if (!response.ok) {
      const text = await response.text();
      throw new Error(text || 'CSV export failed.');
    }
    const csvText = await response.text();
    const blob = new Blob([csvText], { type: 'text/csv' });
    triggerDownload(blob, 'gtm-audit-report.csv');
  } catch (err) {
    setStatus(`Error: ${err.message}`);
  }
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function setStatus(message) {
  statusEl.textContent = message;
}

function setAllSectionsExpanded(expanded) {
  const sections = findingsEl.querySelectorAll('details.collapsible');
  for (const section of sections) {
    section.open = expanded;
  }
}

function renderTagList(tags) {
  const sorted = [...tags]
    .map((tag) => (tag && tag.name ? tag.name : 'Unnamed tag'))
    .sort((a, b) => a.localeCompare(b));

  const items = sorted.map((name) => `<li>${escapeHtml(name)}</li>`).join('');
  return `<ul class="tag-list">${items}</ul>`;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeText(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function getDeprecatedUaTagCount(uaFindings) {
  if (!Array.isArray(uaFindings) || !uaFindings.length) return 0;
  const grouped = uaFindings.find((finding) => Array.isArray(finding.tags));
  if (grouped) return grouped.tags.length;
  return uaFindings.length;
}
