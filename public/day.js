/* Day loader shared by the front page and the board pages.
   Phoenix can run several times a day; each run is its own file (YYYY-MM-DD, YYYY-MM-DD-2, ...).
   The site shows one entry per date: all of that day's runs merged, each story once (matched by id),
   using the newest run's version. Owner request 2026-10-23: "group those on terms of date. and not
   create multiple categories." The run files themselves are never changed. */
(function () {
  const dateOf = file => String(file).slice(0, 10);
  const runOf = file => { const m = /^\d{4}-\d{2}-\d{2}-(\d+)$/.exec(file); return m ? Number(m[1]) : 1; };

  // index.json (newest first) -> [{ date, label, files: [oldest..newest] }], newest date first.
  function groupDays(editions) {
    const byDate = new Map();
    editions.forEach(e => {
      const d = dateOf(e.file);
      if (!byDate.has(d)) byDate.set(d, { date: d, label: String(e.label || d).replace(/\s*\(run \d+\)\s*$/, ''), files: [] });
      byDate.get(d).files.push(e.file);
    });
    const days = [...byDate.values()];
    days.forEach(day => day.files.sort((a, b) => runOf(a) - runOf(b)));
    return days.sort((a, b) => (a.date < b.date ? 1 : -1));
  }

  // runs: edition objects, oldest first. Returns one edition-shaped object.
  function merge(day, runs) {
    const newest = runs[runs.length - 1];
    const order = [], secs = new Map();
    runs.forEach(run => { run.sections.forEach(sec => {
      if (!secs.has(sec.id)) { secs.set(sec.id, { meta: sec, stories: new Map() }); order.push(sec.id); }
      const slot = secs.get(sec.id);
      slot.meta = sec; // newest title and blurb win
      sec.stories.forEach(st => {
        // A story moved to another board in a later run (war stories went from geo to krieg on 2026-10-30) is shown
        // once, on its newest board. A story carried over unchanged keeps its own "generated" time.
        secs.forEach(other => other.stories.delete(st.id));
        slot.stories.set(st.id, { ...st, generated: st.generated || run.generated });
      });
    });
    (run.withdrawn || []).forEach(id => secs.forEach(other => other.stories.delete(id))); });
    // A later run can list story ids in "withdrawn" to take them off the day's page without editing an earlier
    // run's file (added 2026-11-02, when a non-tech story was taken off /tech/; owner rule: "tech should only have
    // tech related news.").
    const newestOrder = newest.sections.map(s => s.id);
    const ids = [...newestOrder, ...order.filter(id => !newestOrder.includes(id))];
    const notes = [...(newest.notes || [])];
    if (runs.length > 1) notes.push(`This page merges ${runs.length} Phoenix runs from ${day.label} (${runs.map(r => r.generated).join('; ')}). A story that appeared in more than one run is shown once, in its newest version.`);
    return {
      ...newest,
      edition: day.label,
      notes,
      runs: runs.length,
      sections: ids.map(id => ({ ...secs.get(id).meta, stories: [...secs.get(id).stories.values()] })),
    };
  }

  // Reads ?d=YYYY-MM-DD (or an old ?e=<file> link, mapped to its date).
  async function loadDay(params) {
    let editions = [];
    try { const r = await fetch('/data/index.json', { cache: 'no-cache' }); if (r.ok) editions = await r.json(); } catch (e) {}
    const days = groupDays(editions);
    const asked = params.get('d') || (params.get('e') ? dateOf(params.get('e')) : null);
    const day = days.find(d => d.date === asked) || days[0];
    if (!day) {
      // No index: fall back to latest.json alone.
      const r = await fetch('/data/latest.json', { cache: 'no-cache' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return { days, day: null, isLatest: true, data: await r.json() };
    }
    const runs = (await Promise.all(day.files.map(async f => {
      try { const r = await fetch(`/data/${encodeURIComponent(f)}.json`, { cache: 'no-cache' }); return r.ok ? r.json() : null; } catch (e) { return null; }
    }))).filter(Boolean);
    if (!runs.length) throw new Error('no edition file could be loaded');
    return { days, day, isLatest: day === days[0], data: merge(day, runs) };
  }

  // Section id -> URL and label. The data keeps the id "india"; the site shows /ind/ (owner request 2026-10-23:
  // "chagne the name to IND instead of india"). /india/ redirects to /ind/ (public/_redirects).
  const slug = id => (id === 'india' ? 'ind' : id);

  // Editions box as a week pager (owner request 2026-12-23: "a system like google has at the bottom of SERP which
  // shows 1,2,3 .. instead you will have weeks there"). Only the chosen week's dates are listed; below them is one line of week links
  // (Monday to Sunday, newest on the left, oldest on the right) that scrolls sideways. Links below the dates, not
  // buttons above them: owner request 2026-12-23. Used by index.html and board.js.
  // list: the <ul>; day: the day being viewed; latestHref: link of the newest day.
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const escHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function weekOf(date) { // YYYY-MM-DD of that week's Monday (UTC maths, so no time zone shift)
    const d = new Date(date + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
    return d.toISOString().slice(0, 10);
  }
  function weekLabel(monday, thisYear) {
    const a = new Date(monday + 'T00:00:00Z'), b = new Date(a);
    b.setUTCDate(b.getUTCDate() + 6);
    const from = a.getUTCMonth() === b.getUTCMonth() ? a.getUTCDate() : `${a.getUTCDate()} ${MON[a.getUTCMonth()]}`;
    const year = b.getUTCFullYear() !== thisYear ? ` ${b.getUTCFullYear()}` : '';
    return `${from}-${b.getUTCDate()} ${MON[b.getUTCMonth()]}${year}`;
  }
  function renderEditions(list, days, day, latestHref) {
    let strip = list.parentNode.querySelector('.weeks');
    if (!days.length) { if (strip) strip.remove(); list.innerHTML = '<li class="small">none yet</li>'; return; }
    const weeks = [...new Set(days.map(d => weekOf(d.date)))];
    const thisYear = Number(weekOf(days[0].date).slice(0, 4));
    if (!strip) {
      strip = document.createElement('nav');
      strip.className = 'weeks';
      strip.setAttribute('aria-label', 'Editions by week');
      list.after(strip);
    }
    const show = week => {
      strip.querySelectorAll('a').forEach(b => {
        const on = b.dataset.week === week;
        if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
        // Move only the strip, never the page.
        if (on) strip.scrollLeft = b.offsetLeft - (strip.clientWidth - b.offsetWidth) / 2;
      });
      list.innerHTML = days.filter(d => weekOf(d.date) === week).map(d => {
        const here = day && day.date === d.date;
        return `<li><a href="${d === days[0] ? latestHref : `?d=${encodeURIComponent(d.date)}`}">${here ? `<b>${escHtml(d.label)}</b>` : escHtml(d.label)}</a>` +
          (d.files.length > 1 ? ` <span class="small">(${d.files.length} runs)</span>` : '') +
          (d === days[0] ? ' <span class="small">(latest)</span>' : '') + (here ? ' <span class="small">(viewing)</span>' : '') + '</li>';
      }).join('');
    };
    strip.innerHTML = weeks.map(w => {
      // The address is that week's newest day (for open in new tab); a plain click only switches the dates shown.
      const first = days.find(d => weekOf(d.date) === w);
      return `<a href="${first === days[0] ? latestHref : `?d=${encodeURIComponent(first.date)}`}" data-week="${w}">${weekLabel(w, thisYear)}</a>`;
    }).join('');
    strip.onclick = e => {
      const b = e.target.closest('a');
      if (!b || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      // Weeks have different numbers of dates: keep the links under the pointer when the list above changes height.
      const top = strip.getBoundingClientRect().top;
      show(b.dataset.week);
      window.scrollBy(0, strip.getBoundingClientRect().top - top);
    };
    show(weekOf((day || days[0]).date));
  }

  window.Nachrichts = { loadDay, groupDays, merge, slug, renderEditions };
})();
