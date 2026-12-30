// OpenAI marks its models "chat"; others leave the type out.
export const canChat = (model) => model.enabled !== false && (model.type ?? 'chat') === 'chat';

/** Regular models before "-fast" ones, then the most recently released. */
export const newestFirst = (a, b) => Number(a.id.includes('-fast')) - Number(b.id.includes('-fast'))
  || (b.time?.released ?? 0) - (a.time?.released ?? 0);
