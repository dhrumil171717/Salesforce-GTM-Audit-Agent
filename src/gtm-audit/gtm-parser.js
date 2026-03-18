function parseContainer(containerJson) {
  const containerVersion = containerJson?.containerVersion || {};
  const tags = Array.isArray(containerVersion.tag) ? containerVersion.tag : [];
  const triggers = Array.isArray(containerVersion.trigger) ? containerVersion.trigger : [];

  const triggerMap = new Map();
  for (const trigger of triggers) {
    const id = String(trigger.triggerId || '');
    if (!id) continue;
    triggerMap.set(id, trigger.name || `Trigger ${id}`);
  }

  const normalizedTags = tags.map((tag) => normalizeTag(tag, triggerMap));

  return {
    accountId: containerJson?.accountId || null,
    containerId: containerJson?.containerId || null,
    containerName: containerVersion?.container?.name || null,
    workspaceName: containerVersion?.name || null,
    tags: normalizedTags,
    triggers: triggers.map((trigger) => ({
      id: String(trigger.triggerId || ''),
      name: trigger.name || '',
      type: trigger.type || '',
    })),
  };
}

function normalizeTag(tag, triggerMap) {
  const parameters = flattenParameters(tag.parameter || []);
  const firingTriggerIds = Array.isArray(tag.firingTriggerId)
    ? tag.firingTriggerId.map((id) => String(id))
    : [];
  const blockingTriggerIds = Array.isArray(tag.blockingTriggerId)
    ? tag.blockingTriggerId.map((id) => String(id))
    : [];

  return {
    id: String(tag.tagId || ''),
    name: tag.name || '',
    type: tag.type || '',
    firingTriggerIds,
    blockingTriggerIds,
    firingTriggerNames: firingTriggerIds.map((id) => triggerMap.get(id) || `Trigger ${id}`),
    blockingTriggerNames: blockingTriggerIds.map((id) => triggerMap.get(id) || `Trigger ${id}`),
    consentSettings: tag.consentSettings || null,
    notes: tag.notes || '',
    parameters,
    raw: tag,
  };
}

function flattenParameters(parameters, path = '') {
  const out = [];
  for (const param of parameters) {
    const key = path ? `${path}.${param.key || 'unknown'}` : (param.key || 'unknown');

    if (param.type === 'list' && Array.isArray(param.list)) {
      out.push(...flattenParameters(param.list, key));
      continue;
    }

    if (param.type === 'map' && Array.isArray(param.map)) {
      out.push(...flattenParameters(param.map, key));
      continue;
    }

    out.push({
      key,
      type: param.type || 'unknown',
      value: readParamValue(param),
    });
  }

  return out;
}

function readParamValue(param) {
  if (typeof param.value === 'string') return param.value;
  if (typeof param.integer === 'string') return param.integer;
  if (typeof param.boolean === 'boolean') return String(param.boolean);
  if (typeof param.template === 'string') return param.template;
  if (typeof param.map === 'string') return param.map;
  return '';
}

module.exports = {
  parseContainer,
};
