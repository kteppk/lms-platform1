const NewsLinks = (() => {
  const entities = {'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'};
  const escape = value => value.replace(/[&<>"']/g, char => entities[char]);
  const closing = {')':'(', ']':'[', '}':'{'};

  function trimPunctuation(candidate) {
    let label = candidate.replace(/[.,!?;:]+$/, '');
    while (closing[label.at(-1)]) {
      const end = label.at(-1);
      if (label.split(end).length <= label.split(closing[end]).length) break;
      label = label.slice(0, -1).replace(/[.,!?;:]+$/, '');
    }
    return label;
  }

  function render(value, {limit = Infinity, truncated = false} = {}) {
    const body = String(value ?? '');
    const preview = body.slice(0, limit);
    let output = '', cursor = 0;
    for (const match of body.matchAll(/(?<![\p{L}\p{N}@./])(?:https?:\/\/|www\.)[^\s<>"'«»“”„…`\\]+/giu)) {
      const start = match.index;
      if (start >= preview.length) break;
      if (truncated && start + match[0].length === body.length) break;
      const label = trimPunctuation(match[0]);
      const end = start + label.length;
      if (end > preview.length) break;

      let url;
      try { url = new URL(/^www\./i.test(label) ? 'https://' + label : label); }
      catch { continue; }
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) continue;
      const external = url.origin !== location.origin ? ' target="_blank" rel="noopener noreferrer"' : '';
      output += escape(body.slice(cursor, start)) + `<a href="${escape(url.href)}"${external}>${escape(label)}</a>`;
      cursor = end;
    }
    return output + escape(preview.slice(cursor));
  }

  return {render};
})();
