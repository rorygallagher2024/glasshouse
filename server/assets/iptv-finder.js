/*
 * iptv-finder.js - the screen that finds, adds, orders and removes IPTV
 * channels with the remote. The TV app's IPTV tab and Glasshouse Home's Add
 * channels tile both open it.
 *
 * One list of channels serves both of its views. "find" looks through all the
 * provider's channels by name, country, group and quality; "mine" holds the
 * channels added (the server's lineup). Each row ends in the things that can be
 * done to it, and Left and Right choose between them, so nothing needs a held
 * key or a colour key: Magic Remotes from 2025 on have none.
 *
 * Only the rows on screen are ever in the page: a provider can list 50,000
 * channels in 900 groups.
 *
 * install(h) is handed the page's own: esc, flash (a short message),
 * getJson and postJson, place (puts the screen's element in the page), and shown and closed,
 * called as it comes and goes, closed(changed) saying whether anything was
 * edited. homeFirst puts Home's row before My channels in what a found channel
 * offers. The page passes on its keys, clicks and pointer (key, click, hover).
 * Strict ES5, as every page the TV's own browser shows.
 */
(function () {
  var PAGE_SIZE = 100;
  // The next page is asked for this many rows before the end is reached.
  var PAGE_AHEAD = 20;
  var TYPING_PAUSE_MS = 400;
  var PENDING_POLL_MS = 2500;
  var CONFIRM_MS = 5000;
  var QUALITY_ORDER = ['uhd', 'fhd', 'hd', 'sd', 'raw', 'hevc', 'hdr'];

  /** @param {any} h */
  function install(h) {
    var esc = h.esc, names = /** @type {any} */ (window).TVWebIptvNames;
    var lineup = null, byId = {}, groupsOf = {};
    var ui = null, view = null, edits = [], editing = false, changed = false, lineupReadId = 0, pollTimer = null;
    var pointerX = -1, pointerY = -1;

    /** @returns {any} */
    function q(id) { return document.getElementById(id); }
    function num(n) { try { return Number(n).toLocaleString(); } catch (e) { return String(n); } }
    function countText(n) { return n === 1 ? t('home.tv.oneChannel', '1 channel') : t('home.tv.channels', '{n} channels', { n: num(n) }); }

    // ---- the server ----

    // null for an answer that did not come, or that was a refusal.
    function getJson(url, cb) { h.getJson(url, function (d) { cb(d && d.ok !== false ? d : null); }); }

    function loadLineup(cb) {
      var readId = ++lineupReadId;
      getJson('/api/iptv/lineup', function (d) {
        if (readId !== lineupReadId) return;
        if (d) {
          lineup = d;
          byId = {};
          d.channels.forEach(function (c) { byId[c.id] = c; });
        }
        if (cb) cb(!!d);
      });
    }

    function sectionsPending() { return !!lineup && lineup.sections.some(function (s) { return s.state === 'pending'; }); }

    /*
     * Edits go one at a time in the order pressed, so OK, Down, OK, Down adds a
     * run of channels without waiting for each. The row shows the change at once.
     */
    function edit(body, done) {
      edits.push({ body: body, done: done });
      nextEdit();
    }
    function nextEdit() {
      if (editing || !edits.length) return;
      var e = edits.shift();
      editing = true;
      lineupReadId++;
      clearTimeout(pollTimer);
      h.postJson('/api/iptv/lineup', e.body, function (r) {
        editing = false;
        r = r || { ok: false };
        var ok = r.ok !== false;
        if (ok) changed = true;
        else h.flash(editError(r));
        if (e.done) e.done(ok, r);
        if (edits.length) return nextEdit();
        // What the server made of them, once the last is in.
        if (view && view.closing) return close();
        if (view) loadLineup(lineupRead);
      });
    }
    function lineupRead(ok) {
      if (!view) return;
      if (!ok) return h.flash(t('home.tv.failed', 'That didn’t load. Back, then try again.'));
      if (view.kind === 'mine' && view.pending && !view.moving && !view.items.some(function (it) { return it.gone; })) fillMine(true);
      else draw();
      watchPending();
    }
    function watchPending() {
      clearTimeout(pollTimer);
      view.pending = sectionsPending();
      if (view.pending) pollTimer = setTimeout(function () { if (view && !editing) loadLineup(lineupRead); }, PENDING_POLL_MS);
    }

    function editError(r) {
      if (r.error === 'full') return t('tv.iptv.err.homeFull', 'Home’s row is full at {n} channels. Take one off first.', { n: r.max || 60 });
      if (r.error === 'lineup-full') return t('tv.iptv.err.full', 'My channels is full at {n}. Remove some first.', { n: num(r.max || 2000) });
      return t('tv.iptv.err.save', 'That was not saved. Try again.');
    }

    // ---- names ----

    // A channel as a viewer knows it; the owner's own name for it stands as written.
    function label(c) {
      if (c.renamed) return { name: c.name, tags: '' };
      var tidy = names.tidyName(c.name);
      return { name: tidy.name, tags: names.tagText(tidy.tags) };
    }
    function qualityName(mark) {
      return { uhd: '4K', fhd: 'Full HD', hd: 'HD', sd: 'SD', raw: 'RAW', hevc: 'HEVC', hdr: 'HDR' }[mark];
    }
    // "UK" of "UK| SPORT", as the server reads it (iptv-parse regionOf).
    function regionOf(group) {
      var m = /^\s*([^|]{1,14}?)\s*\|/.exec(group);
      return m ? m[1].toUpperCase() : '';
    }
    function groupName(name, inRegion) {
      var own = inRegion ? name.replace(/^[^|]*\|/, '') : name;
      return names.tidyGroup(own) || names.tidyGroup(name) || t('home.tv.ungrouped', 'Channels');
    }

    // ---- opening and closing ----

    function build() {
      if (ui) return;
      ui = document.createElement('section');
      ui.id = 'ivScreen';
      ui.innerHTML =
        '<div id="ivAsk"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21"/></svg>' +
        '<input id="ivQuery" type="text" autocomplete="off" spellcheck="false" maxlength="60"><span id="ivCount"></span></div>' +
        '<div id="ivChips"></div><div id="ivList"><div id="ivRows"></div><div id="ivBar"><i></i></div></div><div id="ivFoot"><span id="ivSays"></span><span id="ivRaw"></span></div>';
      h.place(ui);
      q('ivQuery').addEventListener('input', function () {
        if (!view) return;
        clearTimeout(view.timer);
        view.timer = setTimeout(queryTyped, TYPING_PAUSE_MS);
      });
      // The TV's keyboard closed by its own Back, which the page is not sent.
      document.addEventListener('keyboardStateChange', /** @param {any} e */ function (e) {
        if (view && view.typing && e.detail && e.detail.visibility === false) stopTyping(false);
      });
    }

    function show(next) {
      build();
      view = next;
      changed = false;
      h.shown();
      ui.className = 'on ' + view.kind;
      q('ivQuery').value = '';
      q('ivQuery').setAttribute('placeholder', view.kind === 'find' ? t('tv.iptv.ask', 'Name, country or quality, such as news 4k') : t('tv.iptv.askMine', 'Find in my channels'));
    }

    function close() {
      if (!view) return;
      // Home must see the last edit even if Back follows OK immediately.
      if (editing) { view.closing = true; draw(); return; }
      clearTimeout(pollTimer);
      clearTimeout(view.timer);
      q('ivQuery').blur();
      view = null;
      ui.className = '';
      h.closed(changed);
    }

    // zone: where the focus is ('ask', 'chips' or 'list'). col: the action in focus along a row. nothing: no playlist to look through.
    function newView(kind) {
      return { kind: kind, zone: 'ask', typing: false, q: '', items: [], total: 0, row: 0, top: 0, col: 0, chip: 0, gen: 0, loading: true, timer: null, message: '',
        list: 'channels', pl: null, region: '', group: null, whole: false, quality: '', qualities: {}, page: 0, filter: 'all', moving: null, confirm: null, places: {}, playlists: [], starting: true, nothing: false };
    }

    function openFind() {
      show(newView('find'));
      draw();
      var v = view;
      getJson('/api/iptv/playlists', function (d) {
        if (view !== v) return;
        v.playlists = (d ? d.playlists : []).filter(function (p) { return p.ready; });
        if (!v.playlists.length) {
          v.loading = false;
          v.nothing = true;
          var broken = d && d.playlists.filter(function (p) { return p.error && !p.refreshing; })[0];
          v.message = !d ? t('home.tv.failed', 'That didn’t load. Back, then try again.')
            : broken ? t('tv.iptv.unread', '{name} couldn’t be read. The dashboard’s TV & Radio tab says why.', { name: broken.label })
            : d.playlists.length ? t('home.tv.notReady', 'Your playlist is still being read. Try again in a minute.')
            : t('home.tv.noPlaylists', 'Add a playlist on the dashboard’s TV & Radio tab first.');
          return draw();
        }
        v.pl = v.playlists[0].id;
        startLineup(function () { loadGroups(function () { look(0); }); });
      });
    }

    function startLineup(then) {
      var v = view;
      loadLineup(function (ok) {
        if (view !== v) return;
        if (!ok) {
          v.loading = false;
          v.nothing = true;
          v.message = t('home.tv.failed', 'That didn’t load. Back, then try again.');
          return draw();
        }
        v.starting = v.kind === 'find';
        watchPending();
        then();
      });
    }

    function openMine(filter) {
      show(newView('mine'));
      view.filter = filter;
      view.zone = 'list';
      startLineup(fillMine);
      draw();
    }

    // ---- finding channels ----

    function loadGroups(then) {
      var v = view, pl = v.pl;
      getJson('/api/iptv/groups?pl=' + encodeURIComponent(pl), function (d) {
        if (view !== v || v.pl !== pl) return;
        if (v.starting) {
          v.starting = false;
          v.loading = false;
        }
        if (!d) {
          v.message = t('home.tv.failed', 'That didn’t load. Back, then try again.');
          if (v.items.length) h.flash(v.message);
          return draw();
        }
        groupsOf[v.pl] = d.groups.filter(function (g) { return !g.hidden; });
        then();
      });
    }

    function regions() {
      var out = [], at = {};
      (groupsOf[view.pl] || []).forEach(function (g) {
        var key = regionOf(g.name);
        if (!key) return;
        if (!at[key]) { at[key] = { kind: 'region', key: key, name: key, count: 0, added: 0, groups: 0, about: [] }; out.push(at[key]); }
        at[key].count += g.count;
        at[key].groups++;
        at[key].added += g.section || g.inLineup ? 1 : 0;
        var own = groupName(g.name, true);
        if (at[key].about.length < 4 && at[key].about.indexOf(own) === -1) at[key].about.push(own);
      });
      // Where the owner already has channels first, then the largest.
      return out.sort(function (a, b) { return b.added - a.added || b.count - a.count; });
    }

    /*
     * The list to choose from while nothing is asked for: the countries the
     * provider files its groups under, with the groups of no country after
     * them, then a country's groups. A provider that names no countries has its
     * groups listed at once.
     */
    function showPlaces() {
      var v = view, list = v.region ? [] : regions(), countries = list.length;
      v.list = countries > 1 ? 'regions' : 'groups';
      var groups = (groupsOf[v.pl] || []).filter(function (g) {
        return v.region ? regionOf(g.name) === v.region : v.list === 'groups' || !regionOf(g.name);
      }).map(function (g) {
        return { kind: 'group', key: g.name, name: groupName(g.name, !!v.region), tags: names.tagText(names.tidyName(g.name).tags), count: g.count, section: g.section || '', some: g.inLineup || 0 };
      });
      if (v.list === 'regions') list = list.concat(groups);
      else {
        list = groups;
        // All of a country read through, for a provider with a hundred groups in it.
        if (v.region) list.unshift({ kind: 'whole', name: t('tv.iptv.wholeRegion', 'All of {name}', { name: v.region }), count: list.reduce(function (n, g) { return n + g.count; }, 0) });
      }
      v.items = list;
      v.total = v.list === 'regions' ? countries : list.length - (v.region ? 1 : 0);
      v.loading = false;
      v.gen++;
      v.message = '';
      v.moving = null;
      var was = v.places[v.region];
      v.row = Math.min(was || 0, Math.max(0, list.length - 1));
      v.top = 0;
      v.col = 0;
      if (v.zone === 'list' && !list.length) v.zone = 'ask';
      draw();
    }

    function wantsPlaces() { return !view.q && view.group === null && !view.quality && !view.whole; }

    // The channels asked for: a search, or a group or country read through in the provider's order.
    function look(page) {
      var v = view, gen = ++v.gen;
      if (!page) {
        if (wantsPlaces()) return showPlaces();
        v.list = 'channels';
        v.items = [];
        v.total = 0;
        v.row = v.top = 0;
        v.message = '';
      }
      v.loading = true;
      v.page = page;
      var url = (v.q ? '/api/iptv/search?q=' + encodeURIComponent(v.q) + '&' : '/api/iptv/browse?') + 'pl=' + encodeURIComponent(v.pl) + '&page=' + page + '&size=' + PAGE_SIZE +
        (v.group !== null ? '&group=' + encodeURIComponent(v.group) : '') + (v.region ? '&region=' + encodeURIComponent(v.region) : '') + (v.quality ? '&quality=' + v.quality : '');
      draw();
      getJson(url, function (d) {
        if (view !== v || gen !== v.gen) return;
        v.loading = false;
        if (!d || (!d.channels.length && v.items.length < d.total)) {
          v.message = t('home.tv.failed', 'That didn’t load. Back, then try again.');
          if (!v.items.length) v.zone = 'ask';
          return draw();
        }
        v.items = v.items.concat(d.channels.map(foundItem));
        v.total = d.total;
        if (!page) v.qualities = d.qualities || {};
        if (!v.total) v.message = nothingFound();
        if (!v.items.length && v.zone === 'list') v.zone = 'ask';
        draw();
      });
    }

    function nothingFound() {
      if (!view.q) return t('tv.iptv.none', 'No channels here');
      return view.region || view.group !== null || view.quality ? t('tv.iptv.noneHere', 'Nothing called “{q}” here. Try every country and any quality.', { q: view.q })
        : t('home.tv.noMatch', 'Nothing called “{q}”', { q: view.q });
    }

    function foundItem(c) {
      var l = label(c);
      return { kind: 'channel', id: view.pl + ':' + c.key, ref: { pl: view.pl, key: c.key, name: c.name, group: c.group }, name: l.name, tags: l.tags, raw: c.name,
        about: names.tidyGroup(c.group), dead: c.drm ? t('home.tv.drmShort', 'DRM') : c.headers || c.unsupported ? t('home.tv.formatShort', 'Can’t play') : '' };
    }

    function queryTyped() {
      if (!view) return;
      var text = q('ivQuery').value.replace(/\s+/g, ' ').replace(/^ | $/g, '');
      // One letter finds nothing worth reading: the list stays as it is until there are two.
      if (text === view.q || text.length === 1) return;
      view.q = text;
      if (view.kind === 'mine') fillMine();
      else look(0);
    }

    // ---- my channels ----

    function mineFilters() {
      var all = lineup ? lineup.channels : [], out = [{ key: 'all', label: t('tv.iptv.all', 'All'), n: all.length }];
      if (!lineup) return out;
      out.push({ key: 'home', label: t('tv.iptv.onHome', 'On Home'), n: lineup.favourites.length });
      lineup.lists.forEach(function (l) { out.push({ key: 'L' + l.id, label: l.name, n: l.ids.length }); });
      if (lineup.sections.length > 1) {
        lineup.sections.forEach(function (s) {
          out.push({ key: s.id, label: s.name || (s.kind === 'group' ? names.tidyGroup(s.group) : t('tv.iptv.single', 'Added one by one')), n: s.count });
        });
      }
      return out;
    }

    function mineIds(filter) {
      if (filter === 'home') return lineup.favourites;
      var own = lineup.lists.filter(function (l) { return 'L' + l.id === filter; })[0];
      if (own) return own.ids;
      return lineup.channels.filter(function (c) { return filter === 'all' || c.sid === filter; }).map(function (c) { return c.id; });
    }

    function fillMine(keepRow) {
      var words = view.q.toLowerCase().split(' ').filter(Boolean);
      view.items = !lineup ? [] : mineIds(view.filter).map(function (id) { return byId[id]; }).filter(Boolean).map(function (c) {
        var l = label(c);
        return { kind: 'mine', id: c.id, ref: c, sid: c.sid, number: c.number, name: l.name, tags: l.tags, raw: c.renamed ? c.provName : c.name, about: names.tidyGroup(c.group), dead: c.missing ? t('home.tv.gone', 'Not in the playlist any more') : '' };
      }).filter(function (item) {
        var text = (item.number + ' ' + item.name + ' ' + item.tags + ' ' + item.about).toLowerCase();
        return words.every(function (w) { return text.indexOf(w) !== -1; });
      });
      view.total = view.items.length;
      view.loading = false;
      view.moving = null;
      if (!keepRow) view.row = view.top = 0;
      view.row = Math.max(0, Math.min(view.row, view.items.length - 1));
      view.message = view.items.length ? '' : view.q ? nothingFound()
        : view.filter === 'home' ? t('tv.iptv.homeEmpty', 'Nothing on Home yet. Under All, choose Put on Home beside a channel.')
        : t('tv.iptv.mineEmpty', 'No channels yet. Find channels is where to add them.');
      if (!view.items.length && view.zone === 'list') view.zone = view.q ? 'ask' : 'chips';
      draw();
    }

    // ---- what can be done to a row ----

    function isFav(id) { return !!(byId[id] && byId[id].fav); }

    function actionsOf(item) {
      if (item.kind === 'region') return [{ act: 'openRegion', opens: true, says: t('tv.iptv.says.region', 'OK opens {name}', { name: item.name }) }];
      if (item.kind === 'whole') return [{ act: 'openWhole', opens: true, says: t('tv.iptv.says.whole', 'OK shows every channel in {name}', { name: view.region }) }];
      if (item.kind === 'group') {
        return [{ act: 'openGroup', opens: true, says: t('tv.iptv.says.group', 'OK shows its channels. Right for the whole group.') },
          item.section ? { act: 'dropGroup', on: true, label: t('tv.iptv.added', 'Added'), says: t('tv.iptv.says.dropGroup', 'OK takes the whole group out of My channels') }
            : { act: 'addGroup', label: t('tv.iptv.addAll', 'Add all'), says: t('tv.iptv.says.addGroup', 'OK adds all {n}, and keeps up as the provider changes the group', { n: num(item.count) }) },
          { act: 'hideGroup', label: t('tv.iptv.hide', 'Hide'), says: t('tv.iptv.says.hide', 'OK leaves this group out of lists and searches. The web dashboard brings it back.') }];
      }
      if (item.gone) return [{ act: 'putBack', label: t('tv.iptv.putBack', 'Put back'), says: t('tv.iptv.says.putBack', 'Removed. OK puts it back.') }];
      var home = isFav(item.id) ? { act: 'offHome', on: true, label: t('tv.iptv.onHome', 'On Home'), says: t('tv.iptv.says.offHome', 'OK takes it off Home’s row') }
        : { act: 'toHome', label: t('tv.iptv.toHome', 'Put on Home'), says: t('tv.iptv.says.toHome', 'OK puts it on Home’s row') };
      if (item.kind === 'mine') {
        var own = [home];
        if (canMove()) {
          own.push(view.moving === item ? { act: 'drop', on: true, label: t('tv.iptv.moving', 'Moving'), says: t('tv.iptv.says.moving', 'Up and Down move it. OK leaves it here.') }
            : { act: 'move', label: t('tv.iptv.move', 'Move'), says: t('tv.iptv.says.move', 'OK picks it up, then Up and Down move it') });
        }
        own.push({ act: 'remove', label: t('tv.iptv.remove', 'Remove'), says: t('tv.iptv.says.remove', 'OK takes it out of My channels') });
        return own;
      }
      if (item.dead && !byId[item.id]) return [{ act: '', label: item.dead, says: t('tv.iptv.says.dead', 'This channel can’t play on the TV') }];
      var add = byId[item.id] ? { act: 'remove', on: true, label: t('tv.iptv.added', 'Added'), says: t('tv.iptv.says.remove', 'OK takes it out of My channels') }
        : { act: 'add', label: t('tv.iptv.add', 'Add'), says: h.homeFirst ? t('tv.iptv.says.addOnly', 'OK adds it to the guide, and not to Home’s row') : t('tv.iptv.says.add', 'OK adds it to My channels. Right puts it on Home as well.') };
      return h.homeFirst ? [home, add] : [add, home];
    }

    // A place in the owner's order: not while the list is filtered, nor in a list of the owner's, which the guide's menu orders.
    function canMove() { return !view.q && view.filter.charAt(0) !== 'L'; }

    // Shown at once and put right if the server refuses: a lineup entry stands in until the real one is read.
    function mark(item, inMine, fav) {
      if (!inMine) { delete byId[item.id]; return; }
      var c = byId[item.id] || { id: item.id, name: item.raw, group: item.about, number: '' };
      c.fav = fav;
      byId[item.id] = c;
    }
    function change(item, body, inMine, fav, done) {
      var was = byId[item.id], wasFav = isFav(item.id);
      mark(item, inMine, fav);
      edit(body, function (ok, r) {
        // Added, but the row on Home had no room for it.
        if (ok && r.full) { mark(item, true, false); h.flash(editError({ error: 'full' })); }
        else if (!ok) { if (was) { was.fav = wasFav; byId[item.id] = was; } else delete byId[item.id]; }
        if (done) done(ok, r);
        if (view) draw();
      });
      draw();
    }

    // Whether this is the second press of what takes a whole group out.
    function confirmed(item, ask) {
      if (view.confirm && view.confirm.item === item && Date.now() - view.confirm.at < CONFIRM_MS) { view.confirm = null; return true; }
      view.confirm = { item: item, at: Date.now() };
      h.flash(ask);
      return false;
    }

    function groupEdit(body, note) {
      var v = view, pl = v.pl;
      edit(body, function (ok) {
        if (ok && note) h.flash(note);
        if (view !== v || v.pl !== pl) return;
        loadGroups(function () {
          if (v.list === 'channels') return;
          v.places[v.region] = v.row;
          var col = v.col;
          showPlaces();
          v.col = col;
          draw();
        });
      });
    }

    function run(item, action) {
      switch (action.act) {
        case 'openRegion':
          view.places[''] = view.row;
          view.region = item.key;
          return look(0);
        case 'openWhole':
          view.places[view.region] = view.row;
          view.whole = true;
          return look(0);
        case 'openGroup':
          view.places[view.region] = view.row;
          view.group = item.key;
          return look(0);
        case 'addGroup':
          item.section = 'pending';
          draw();
          return groupEdit({ action: 'add-group', pl: view.pl, group: item.key }, t('tv.iptv.groupAdded', 'All of {name} is in My channels', { name: item.name }));
        case 'dropGroup':
          if (item.section === 'pending' || !confirmed(item, t('tv.iptv.dropAgain', 'Press OK again to take out all of {name}', { name: item.name }))) return;
          return groupEdit({ action: 'remove-section', section: item.section }, t('tv.iptv.groupDropped', '{name} is out of My channels', { name: item.name }));
        case 'hideGroup':
          return groupEdit({ action: 'hide', pl: view.pl, groups: [item.key], hidden: true }, t('tv.iptv.groupHidden', '{name} is hidden', { name: item.name }));
        case 'add':
          return change(item, { action: 'add', channels: [item.ref] }, true, false);
        case 'toHome':
          return change(item, byId[item.id] ? { action: 'star', id: item.id, on: true } : { action: 'add', channels: [item.ref], favourite: true }, true, true);
        case 'offHome':
          return change(item, { action: 'star', id: item.id, on: false }, true, false);
        case 'remove':
          if (item.kind === 'mine') { item.gone = { fav: isFav(item.id), pending: true, ref: item.ref }; view.col = 0; }
          return change(item, { action: 'remove', ids: [item.id] }, false, false, function (ok, r) {
            if (!ok) item.gone = null;
            else if (item.gone) { item.gone.pending = false; item.gone.removal = r.removal; }
          });
        case 'putBack':
          return putBack(item);
        case 'move':
          view.moving = item;
          view.moved = false;
          return draw();
        case 'drop':
          return dropMoved();
      }
    }

    // The last thing done is undone, which returns the channel to its place; anything older is added again, at the end.
    function putBack(item) {
      var gone = item.gone, c = gone.ref, cut = item.id.indexOf(':');
      if (gone.pending) return;
      item.gone = null;
      change(item, { action: 'add', undoRemoval: gone.removal,
        channels: [{ pl: item.id.slice(0, cut), key: item.id.slice(cut + 1), name: c.provName || c.name, group: c.group }], favourite: gone.fav }, true, gone.fav,
        function (ok) { if (!ok) item.gone = gone; });
    }

    // Within its own group: that is where the server keeps an order.
    function shiftMoved(d) {
      var to = view.row + d, other = view.items[to];
      if (!other || (view.filter !== 'home' && other.sid !== view.moving.sid)) return;
      view.items[to] = view.moving;
      view.items[view.row] = other;
      var number = other.number;
      if (view.filter !== 'home') { other.number = view.moving.number; view.moving.number = number; }
      view.row = to;
      view.moved = true;
      draw();
    }
    function dropMoved() {
      var item = view.moving, moved = view.moved;
      view.moving = null;
      draw();
      if (!moved) return;
      var kept = view.items.filter(function (x) { return !x.gone && (view.filter !== 'home' || isFav(x.id)); });
      edit(view.filter === 'home' ? { action: 'favourites', keepOthers: true, ids: kept.map(function (x) { return x.id; }) }
        : { action: 'order', section: item.sid, ids: kept.filter(function (x) { return x.sid === item.sid; }).map(function (x) { return x.id; }) }, function (ok) {
          if (!ok && view) fillMine(true);
        });
    }

    // ---- the filters above the list ----

    /** @returns {any[]} */
    function chips() {
      if (view.kind === 'mine') {
        return mineFilters().map(function (f) {
          return { label: f.label, n: f.n, on: f.key === view.filter, pick: function () { view.filter = f.key; fillMine(); } };
        });
      }
      var out = [], many = view.playlists;
      if (many.length > 1) {
        var at = many.map(function (p) { return p.id; }).indexOf(view.pl), following = many[(at + 1) % many.length];
        out.push({ label: many[at].label, opens: true, pick: function () {
          view.pl = following.id;
          view.region = '';
          view.group = null;
          view.places = {};
          view.whole = false;
          view.gen++;
          view.items = [];
          view.total = view.row = view.top = 0;
          view.message = '';
          view.loading = view.starting = true;
          draw();
          loadGroups(function () { look(0); });
        } });
      }
      if (view.region || regions().length > 1) {
        out.push({ label: view.region || t('tv.iptv.everywhere', 'Every country'), opens: true, set: !!view.region, pick: function () { place('', null); } });
      }
      if (view.region || view.group !== null) {
        out.push({ label: view.group !== null ? groupName(view.group, !!view.region) : t('tv.iptv.allGroups', 'All its groups'), opens: true, set: view.group !== null, pick: function () { place(view.region, null); } });
      }
      out.push({ label: t('tv.iptv.anyQuality', 'Any quality'), on: !view.quality, gap: true, pick: function () { quality(''); } });
      QUALITY_ORDER.forEach(function (mark) {
        var n = view.qualities[mark] || 0;
        var counted = view.list !== 'regions' && view.list !== 'groups';
        if (counted && !n && view.quality !== mark) return;
        out.push({ label: qualityName(mark), n: counted ? n : 0, on: view.quality === mark, pick: function () { quality(mark); } });
      });
      return out;
    }
    // Back to choosing a place, whatever is typed standing by for it.
    function place(region, group) {
      view.region = region;
      view.group = group;
      view.whole = false;
      view.zone = 'list';
      showPlaces();
    }
    function quality(mark) {
      view.quality = mark;
      look(0);
      view.chip = Math.max(0, chips().map(function (c) { return !!c.on; }).lastIndexOf(true));
      draw();
    }

    // ---- drawing ----

    function rowsShown() {
      var first = q('ivRows').firstChild;
      var each = first && first.offsetHeight ? first.offsetHeight : window.innerHeight * 0.066;
      return Math.max(1, Math.floor(q('ivList').clientHeight / each));
    }

    function rowHtml(item, i, prev) {
      var focus = i === view.row && view.zone === 'list', acts = actionsOf(item);
      var col = Math.min(view.col, acts.length - 1);
      var html = '<div class="iv' + (focus ? ' focus' : '') + (item.gone ? ' gone' : '') + (view.moving === item ? ' moving' : '') + '" data-row="' + i + '">';
      if (item.kind === 'mine') html += '<span class="no">' + esc(item.number) + '</span>';
      // A channel's other copies follow it: the name is said once, and what differs stands out.
      var again = item.kind === 'channel' && prev && prev.name === item.name;
      html += '<span class="nm' + (again ? ' again' : '') + '">' + esc(item.name) + '</span>';
      if (item.kind === 'region' || item.kind === 'group' || item.kind === 'whole') {
        html += '<span class="ab">' + esc(item.about ? item.about.join(', ') : (item.tags || '') + (item.some && !item.section ? (item.tags ? ', ' : '') + t('tv.iptv.someAdded', '{n} added', { n: item.some }) : '')) + '</span><span class="ct">' + esc(num(item.count)) + '</span>';
      } else html += '<span class="ql">' + esc(item.tags) + '</span><span class="ab">' + esc(item.kind === 'mine' && item.dead ? item.dead : item.about) + '</span>';
      // Columns stay in line down the list where a row has fewer actions than its neighbours.
      var blank = '<span class="ivdo"></span>', columns = item.kind === 'mine' ? canMove() ? 3 : 2 : item.kind === 'channel' ? 2 : 0;
      for (var c = acts.length; c < columns; c++) html += blank;
      acts.forEach(function (a, n) {
        // What could be done shows on the row in focus; on the others, only what has been.
        html += '<span class="ivdo' + (a.on ? ' on' : '') + (a.opens ? ' opens' : '') + (focus && n === col ? ' at' : '') + '" data-col="' + n + '">' + (a.opens ? '›' : a.on || !a.act || focus ? esc(a.label) : '') + '</span>';
      });
      return html + (item.kind === 'whole' ? blank + blank : '') + '</div>';
    }

    function countLine() {
      if (view.nothing) return '';
      if (view.loading) return view.items.length ? t('tv.iptv.more', 'Reading more…') : view.q ? t('tv.iptv.searching', 'Searching…') : t('tv.loading', 'Loading…');
      if (view.list === 'regions') return t('tv.iptv.countries', '{n} countries', { n: num(view.total) });
      if (view.list === 'groups') return view.total === 1 ? t('tv.iptv.oneGroup', '1 group') : t('tv.iptv.groups', '{n} groups', { n: num(view.total) });
      return countText(view.total - view.items.filter(function (x) { return x.gone; }).length);
    }

    function footLine() {
      if (view.nothing) return '';
      if (view.closing) return t('tv.loading', 'Loading…');
      if (view.message && view.items.length) return view.message;
      if (view.typing) return t('tv.iptv.foot.typing', 'Results show as you type. Down goes to them.');
      if (view.zone === 'ask') return t('tv.iptv.foot.ask', 'OK opens the keyboard. Down for the filters and the list.');
      if (view.zone === 'chips') return t('tv.iptv.foot.chips', 'Left and Right to choose, OK to apply');
      var item = view.items[view.row], acts = item ? actionsOf(item) : [];
      return acts.length ? acts[Math.min(view.col, acts.length - 1)].says : '';
    }

    function drawChips() {
      var list = view.nothing ? [] : chips(), box = q('ivChips');
      view.chip = Math.max(0, Math.min(view.chip, list.length - 1));
      box.innerHTML = list.map(function (c, i) {
        return '<span class="ivf' + (c.on ? ' on' : '') + (c.set ? ' set' : '') + (c.opens ? ' opens' : '') + (view.zone === 'chips' && i === view.chip ? ' at' : '') + '" data-chip="' + i + '">' + esc(c.label) + (c.n ? '<i>' + num(c.n) + '</i>' : '') + '</span>';
      }).join('');
      var at = box.children[view.chip];
      if (at && view.zone === 'chips') box.scrollLeft = Math.max(0, at.offsetLeft - (box.clientWidth - at.offsetWidth) / 2);
    }

    function draw() {
      if (!view) return;
      q('ivAsk').style.display = view.nothing ? 'none' : '';
      q('ivQuery').disabled = view.starting || !!view.closing;
      q('ivAsk').className = (view.zone === 'ask' ? 'at' : '') + (view.typing ? ' typing' : '');
      q('ivCount').textContent = countLine();
      drawChips();
      var shown = rowsShown(), last = view.items.length - 1;
      if (view.row < view.top) view.top = view.row;
      if (view.row >= view.top + shown) view.top = view.row - shown + 1;
      view.top = Math.max(0, Math.min(view.top, Math.max(0, last - shown + 1)));
      var html = '';
      for (var i = view.top; i <= last && i < view.top + shown; i++) html += rowHtml(view.items[i], i, i > view.top ? view.items[i - 1] : null);
      q('ivRows').innerHTML = html || (view.message ? '<p>' + esc(view.message) + '</p>' : '');
      var bar = q('ivBar'), all = Math.max(view.total, view.items.length);
      bar.className = all > shown ? 'on' : '';
      bar.firstChild.style.height = Math.max(4, shown / all * 100) + '%';
      bar.firstChild.style.top = Math.min(96, view.top / all * 100) + '%';
      q('ivSays').textContent = footLine();
      // The provider's own name, whose marks and prefix tell two copies of a channel apart.
      var at = view.zone === 'list' && view.items[view.row];
      q('ivRaw').textContent = at && at.raw ? at.raw : '';
      if (view.kind === 'find' && !view.loading && !view.message && view.list === 'channels' && view.items.length < view.total && view.row > view.items.length - PAGE_AHEAD) look(view.page + 1);
    }

    // ---- the remote ----

    function startTyping() {
      view.zone = 'ask';
      view.typing = true;
      draw();
      q('ivQuery').focus();
    }
    // toList: on to what was found, if anything was.
    function stopTyping(toList) {
      clearTimeout(view.timer);
      view.typing = false;
      q('ivQuery').blur();
      queryTyped();
      if (toList) view.zone = 'list';
      if (!view.items.length && !view.loading) view.zone = 'ask';
      draw();
    }

    // One step back: out of what was opened last, and only then out of the screen.
    function back() {
      if (view.typing) return stopTyping(false);
      if (view.moving) return dropMoved();
      if (view.q) {
        view.q = '';
        q('ivQuery').value = '';
        if (view.kind === 'mine') return fillMine();
        view.zone = 'ask';
        return look(0);
      }
      if (view.kind === 'mine') return close();
      if (view.quality) { view.quality = ''; return look(0); }
      if (view.group !== null || view.whole) return place(view.region, null);
      if (view.region) return place('', null);
      close();
    }

    function moveRow(d) {
      if (view.moving) return shiftMoved(d);
      if (view.zone === 'ask') {
        if (d > 0) { view.zone = 'chips'; view.chip = Math.max(0, chips().map(function (c) { return !!c.on; }).indexOf(true)); }
      } else if (view.zone === 'chips') {
        if (d < 0) view.zone = 'ask';
        else if (view.items.length) view.zone = 'list';
      } else if (d < 0 && view.row === 0) view.zone = 'chips';
      else view.row = Math.max(0, Math.min(view.items.length - 1, view.row + d));
      draw();
    }

    function moveAcross(d) {
      if (view.moving) return;
      if (view.zone === 'chips') view.chip = Math.max(0, view.chip + d);
      else if (view.zone === 'list' && view.items[view.row]) {
        var last = actionsOf(view.items[view.row]).length - 1;
        view.col = Math.max(0, Math.min(last, Math.min(view.col, last) + d));
      }
      draw();
    }

    function ok() {
      if (view.typing) return stopTyping(true);
      if (view.zone === 'ask') return startTyping();
      if (view.zone === 'chips') {
        var chip = chips()[view.chip];
        if (chip) chip.pick();
        return;
      }
      var item = view.items[view.row];
      if (!item) return;
      var acts = actionsOf(item);
      run(item, acts[Math.min(view.col, acts.length - 1)]);
    }

    /*
     * A key while the screen is open; true where it was used. Letters and the
     * arrows along the text go to the field while it is being typed in.
     */
    function key(name) {
      if (!view) return false;
      if (view.closing) return true;
      if (view.starting) { if (name === 'back') close(); return true; }
      if (view.typing && (name === 'left' || name === 'right' || !name)) return false;
      if (name === 'back') back();
      else if (view.nothing) return true;
      else if (name === 'ok') ok();
      else if (name === 'down' && view.typing) stopTyping(true);
      else if (name === 'up' || name === 'down') { if (!view.typing) moveRow(name === 'up' ? -1 : 1); }
      else if (name === 'left' || name === 'right') moveAcross(name === 'left' ? -1 : 1);
      else if (name === 'pageUp' || name === 'pageDown') {
        if (view.zone === 'list' && !view.moving) {
          var by = rowsShown() * (name === 'pageUp' ? -1 : 1);
          view.row = Math.max(0, Math.min(view.items.length - 1, view.row + by));
          view.top += by;
          draw();
        }
      } else return false;
      return true;
    }

    function click(target) {
      if (!view || view.nothing || view.starting || view.closing) return;
      var el = target, col = 0;
      if (view.moving) return dropMoved();
      while (el && el !== ui && el !== document) {
        if (el.id === 'ivAsk') return startTyping();
        if (el.getAttribute('data-col') !== null) col = +el.getAttribute('data-col');
        if (el.getAttribute('data-chip') !== null) {
          if (view.typing) stopTyping(false);
          view.zone = 'chips';
          view.chip = +el.getAttribute('data-chip');
          return ok();
        }
        if (el.getAttribute('data-row') !== null) {
          if (view.typing) stopTyping(false);
          if (!view.items[+el.getAttribute('data-row')]) return;
          view.zone = 'list';
          view.row = +el.getAttribute('data-row');
          view.col = col;
          // The name alone only takes the focus on a channel: a click there should not add or remove one.
          var acts = actionsOf(view.items[view.row]);
          return target.getAttribute('data-col') !== null || acts[0].opens ? ok() : draw();
        }
        el = el.parentNode;
      }
    }

    /*
     * The Magic Remote's pointer over a row or a filter takes the focus there,
     * as the arrows would. The browser reports a pointer lying still again each
     * time the rows under it are redrawn, which would undo every press of an arrow.
     */
    function hover(target, x, y) {
      if (!view || view.starting || view.closing || view.typing || view.moving || (x === pointerX && y === pointerY)) return;
      pointerX = x;
      pointerY = y;
      var col = -1, el = target;
      while (el && el !== ui && el !== document) {
        if (el.getAttribute('data-col') !== null) col = +el.getAttribute('data-col');
        var chip = el.getAttribute('data-chip'), row = el.getAttribute('data-row');
        if (chip !== null) {
          if (view.zone === 'chips' && view.chip === +chip) return;
          view.zone = 'chips';
          view.chip = +chip;
          return draw();
        }
        if (row !== null) {
          if (view.zone === 'list' && view.row === +row && (col === -1 || view.col === col)) return;
          view.zone = 'list';
          view.row = +row;
          if (col !== -1) view.col = col;
          return draw();
        }
        el = el.parentNode;
      }
    }

    return {
      openFind: openFind,
      openMine: openMine,
      close: close,
      key: key,
      click: click,
      hover: hover,
      isOpen: function () { return !!view; },
      isTyping: function () { return !!view && view.typing; },
      loadLineup: loadLineup,
      lineup: function () { return lineup; },
      label: label
    };
  }

  /** @type {any} */ (window).TVWebIptvFinder = { install: install };
})();
