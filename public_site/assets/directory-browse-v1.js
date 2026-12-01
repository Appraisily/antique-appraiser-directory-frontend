/* Local filtering only. Click collection belongs to directory_static_bootstrap. */
(() => {
  const root = document.querySelector('[data-directory-browse]');
  if (!root) return;
  const query = root.querySelector('[data-browse-query]');
  const facet = root.querySelector('[data-browse-facet]');
  const reset = root.querySelector('[data-browse-reset]');
  const count = root.querySelector('[data-browse-count]');
  const empty = root.querySelector('[data-browse-empty]');
  const items = [...root.querySelectorAll('[data-browse-item]')];
  const normalize = (value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const indexed = items.map((el) => ({
    el,
    haystack: normalize(el.dataset.browseSearch),
    facet: el.dataset.browseFacet || '',
  }));
  const groups = [...root.querySelectorAll('[data-browse-group]')].map((el) => ({
    el,
    items: [...el.querySelectorAll('[data-browse-item]')],
  }));
  let lastSingleMatch = null;
  function apply() {
    const rawQuery = normalize(query.value);
    const terms = rawQuery ? rawQuery.split(/\s+/) : [];
    const selectedFacet = facet ? facet.value : '';
    let shown = 0;
    let onlyMatch = null;
    for (let i = 0; i < indexed.length; i += 1) {
      const entry = indexed[i];
      const match = (!selectedFacet || entry.facet === selectedFacet) &&
        terms.every((term) => entry.haystack.includes(term));
      const nextHidden = !match;
      if (entry.el.hidden !== nextHidden) entry.el.hidden = nextHidden;
      if (match) {
        shown += 1;
        onlyMatch = shown === 1 ? entry.el : null;
      }
    }
    lastSingleMatch = onlyMatch;
    for (let i = 0; i < groups.length; i += 1) {
      const group = groups[i];
      const nextHidden = !group.items.some((item) => !item.hidden);
      if (group.el.hidden !== nextHidden) group.el.hidden = nextHidden;
    }
    const nextCount = 'Showing ' + shown + ' of ' + indexed.length + ' ' + root.dataset.directoryBrowse;
    if (count.textContent !== nextCount) count.textContent = nextCount;
    const nextEmptyHidden = shown > 0;
    if (empty.hidden !== nextEmptyHidden) empty.hidden = nextEmptyHidden;
    if (reset) {
      const hasActiveFilter = terms.length > 0 || Boolean(selectedFacet);
      if (reset.hidden !== !hasActiveFilter) reset.hidden = !hasActiveFilter;
    }
  }
  query.addEventListener('input', apply);
  query.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || !lastSingleMatch) return;
    const link = lastSingleMatch.querySelector('a[href]');
    if (link) {
      event.preventDefault();
      link.click();
    }
  });
  facet?.addEventListener('change', apply);
  reset?.addEventListener('click', () => {
    query.value = '';
    if (facet) facet.value = '';
    apply();
    query.focus();
  });
  root.querySelector('[data-browse-controls]').hidden = false;
  apply();
})();
