(() => {
    'use strict';
    const $ = id => document.getElementById(id),
        fast = new URLSearchParams(location.search).get('fast') === '1';
    const HEAT_CAP = 24;
    const spriteCache = new Map();
    let viewerName = null, followName = null, findQuery = '', findName = '', cheerEnabled = true, hubMode = false, hubCatchUp = 0;
    const perf = {fps: 0, frames: 0, last: 0, ducksDrawn: 0, lastMs: 0, cache: 0};
    const PALETTE = [
        ['sunshine','Sunshine','#f9d23c','#dba624','#e88d27'], ['apricot','Apricot','#f6b77e','#d98651','#b85b31'],
        ['coral','Coral','#f29175','#d56b51','#e4a12d'], ['cherry','Cherry','#df5b70','#a82f4c','#edac55'],
        ['mint','Mint','#98ddbd','#59ad8a','#e7a33c'], ['seafoam','Seafoam','#66c6c3','#339491','#e4a354'],
        ['sky','Sky','#a4c9f0','#709ccc','#e69b42'], ['blueberry','Blueberry','#638bd2','#4265a6','#efb151'],
        ['lavender','Lavender','#cfb9ed','#9d85cc','#e99c53'], ['grape','Grape','#9c70bc','#704991','#e8af59'],
        ['blush','Blush','#e9b1d6','#c77dae','#e99c50'], ['cocoa','Cocoa','#a9775e','#754b3b','#edb164'],
        ['ink','Ink','#586681','#333e59','#e5a13c'], ['snow','Snow','#f5edda','#c9bea9','#e7a049']
    ].map(([id, name, body, shade, bill]) => ({id, name, body, shade, bill}));
    const ACCESSORIES = [['none','None'],['top-hat','Top hat'],['crown','Crown'],['sunglasses','Sunglasses'],['cowboy-hat','Cowboy hat'],['party-hat','Party hat'],['bow','Bow'],['headphones','Headphones'],['pirate-hat','Pirate hat'],['santa-hat','Santa hat'],['chain','Chain'],['wizard-hat','Wizard hat'],['halo','Halo']];
    const storageKey = 'knockout-duck-looks';
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(storageKey) || '{}') || {}; } catch (_) {}
    let looks = Object.assign(Object.create(null), saved.looks && typeof saved.looks === 'object' ? saved.looks : {});
    let customizeOpen = typeof saved.customizeOpen === 'boolean' ? saved.customizeOpen : true;
    function saveLooks() { try { localStorage.setItem(storageKey, JSON.stringify({looks, customizeOpen})); } catch (_) {} }
    function randomItem(items) { return items[Math.floor(Math.random() * items.length)]; }
    function assignColor(used) { let available = PALETTE.filter(c => !used.has(c.id)); return randomItem(available.length ? available : PALETTE).id; }
    function ensureLooks(names) {
        let used = new Set(names.filter(n => looks[n] && PALETTE.some(c => c.id === looks[n].colorId)).map(n => looks[n].colorId));
        names.forEach(n => { if (!looks[n] || !PALETTE.some(c => c.id === looks[n].colorId)) { const colorId = assignColor(used); looks[n] = {colorId, accessoryId:'none'}; used.add(colorId); } if (!ACCESSORIES.some(a => a[0] === looks[n].accessoryId)) looks[n].accessoryId = 'none'; });
        saveLooks();
    }
    function lookFor(name) { if (!looks[name]) ensureLooks([name]); const l = looks[name]; return {...l, ...PALETTE.find(c => c.id === l.colorId)}; }
    function setLook(name, change) {
        if (typeof name !== 'string' || !name || !change || typeof change !== 'object') return;
        ensureLooks([name]);
        if (change.colorId === 'random') change = {...change, colorId: randomItem(PALETTE).id};
        if (change.accessoryId === 'random') change = {...change, accessoryId: randomItem(ACCESSORIES.slice(1))[0]};
        if (PALETTE.some(c => c.id === change.colorId)) looks[name].colorId = change.colorId;
        if (ACCESSORIES.some(a => a[0] === change.accessoryId)) looks[name].accessoryId = change.accessoryId;
        saveLooks(); refreshLooks();
    }
    function randomizeColors(reset) { const used = new Set(); state.names.forEach(n => { const id = assignColor(used); used.add(id); looks[n].colorId = id; if (reset) looks[n].accessoryId = 'none'; }); saveLooks(); refreshLooks(); }
    function randomizeAccessories() { state.names.forEach(n => looks[n].accessoryId = randomItem(ACCESSORIES.slice(1))[0]); saveLooks(); refreshLooks(); }
    function duckCanvas(name, cls = 'mini-duck') { return `<canvas class="${cls}" width="112" height="80" data-duck="${esc(name)}" aria-hidden="true"></canvas>`; }
    function paintDucks(root) { root.querySelectorAll('canvas[data-duck]').forEach(c => { const context = c.getContext('2d'); if (context) { context.clearRect(0,0,c.width,c.height); const podium = c.classList.contains('podium-duck'); const preview = c.classList.contains('preview-duck'); const look = lookFor(c.dataset.duck); const size = preview || podium ? .95 : .55; blitDuck(context, c.width/2, preview || podium ? c.height*0.72 : c.height*0.7, size * (c.width/112), look); } }); }
    const lobby = {selected:null, ready:Object.create(null), chosen:new Set(Object.keys(looks))};
    function renderCustomize() {
        if (state.phase !== 'lobby') return;
        const n = lobby.selected, count = state.names.filter(name => lobby.ready[name]).length;
        $('readyCount').textContent = `${count} / ${state.names.length} ready`;
        const q = (lobby.query || '').toLowerCase();
        const filter = lobby.filter || 'all';
        let list = state.names.filter(name => (!q || name.toLowerCase().includes(q)) && (filter==='all' || (filter==='ready'?lobby.ready[name]:!lobby.ready[name])));
        const pageSize = 40, page = lobby.page || 0, pages = Math.max(1, Math.ceil(list.length / pageSize));
        if (page >= pages) lobby.page = 0;
        const slice = list.slice((lobby.page||0)*pageSize, (lobby.page||0)*pageSize + pageSize);
        const selected = n && state.names.includes(n) ? n : list[0];
        if (!$('lobbyTools')) {
            const tools = document.createElement('div');
            tools.id = 'lobbyTools';
            tools.className = 'lobby-tools';
            $('lobbyGrid').parentNode.insertBefore(tools, $('lobbyGrid'));
        }
        $('lobbyTools').innerHTML = `<input id="lobbySearch" placeholder="Search names" value="${esc(lobby.query||'')}"><select id="lobbyFilter"><option value="all">All</option><option value="ready">Ready</option><option value="unready">Not ready</option></select><span class="badge">${count} / ${state.names.length} ready</span>${pages>1?`<button type="button" id="lobbyPrev">‹</button><span>${(lobby.page||0)+1}/${pages}</span><button type="button" id="lobbyNext">›</button>`:''}`;
        $('lobbySearch').oninput = e => { lobby.query = e.target.value; lobby.page = 0; renderCustomize(); };
        $('lobbyFilter').value = filter;
        $('lobbyFilter').onchange = e => { lobby.filter = e.target.value; lobby.page = 0; renderCustomize(); };
        if ($('lobbyPrev')) $('lobbyPrev').onclick = () => { lobby.page = Math.max(0, (lobby.page||0)-1); renderCustomize(); };
        if ($('lobbyNext')) $('lobbyNext').onclick = () => { lobby.page = Math.min(pages-1, (lobby.page||0)+1); renderCustomize(); };
        $('lobbyGrid').innerHTML = slice.map(name => `<button class="lobby-duck ${name===selected?'selected':''}" data-lobby-name="${esc(name)}" aria-pressed="${name===selected}">${duckCanvas(name,'preview-duck')}<strong>${esc(name)}</strong><small class="${lobby.ready[name]?'ready':''}">${lobby.ready[name]?'READY':'NOT READY'}</small></button>`).join('');
        if (selected && selected !== n) lobby.selected = selected;
        if (!n) return;
        const look = lookFor(n);
        $('lobbyCustomize').innerHTML = `<div class="eyebrow">YOUR DUCK</div><h2>${esc(n)}</h2>${duckCanvas(n,'preview-duck lobby-preview')}<h3>Color · ${esc(look.name)}</h3><div class="lobby-palette">${PALETTE.map(c=>`<button data-color="${c.id}" class="swatch ${c.id===look.colorId?'active':''}" style="--swatch:${c.body}" aria-label="${c.name}" title="${c.name}"></button>`).join('')}<button class="secondary" data-color="random">Auto / Random</button></div><h3>Accessory</h3><select id="lobbyAccessory" aria-label="Accessory">${ACCESSORIES.map(([id,label])=>`<option value="${id}" ${id===look.accessoryId?'selected':''}>${label}</option>`).join('')}<option value="random">Random</option></select><button id="lobbyReady" class="${lobby.ready[n]?'secondary':'primary'}">${lobby.ready[n]?'✓ Ready · tap to undo':'Mark ready'}</button>`;
        paintDucks($('lobby'));
    }
    function selectLobbyDuck(name) { if (!state.names.includes(name)) return false; lobby.selected=name; renderCustomize(); return true; }
    function setReady(name, value) { if (!state.names.includes(name)) return false; lobby.ready[name]=!!value; renderCustomize(); return true; }
    function randomizeUnready() { state.names.forEach(n=>{ if (!lobby.ready[n] && !lobby.chosen.has(n)) { looks[n]={colorId:randomItem(PALETTE).id,accessoryId:randomItem(ACCESSORIES.slice(1))[0]}; lobby.chosen.add(n); } }); saveLooks(); refreshLooks(); }
    function refreshLooks() { renderCustomize(); renderBracket(); if (scene && state.phase === 'brawl') drawBrawl(); else if (scene && state.phase !== 'lobby') drawScene(scene, performance.now()); if (state.phase === 'champion') celebrate(); if (state.phase === 'results') results(); }
    const esc = s => String(s).replace(/[&<>"']/g, c => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    } [c]));
    let options = {};
    try { options = JSON.parse(localStorage.getItem('knockout-duck-settings') || '{}'); } catch (_) {}
    let state = {
            title: 'Knockout Duck Race',
            finalMode: options.finalMode === 'race' ? 'race' : 'brawl', hazards: options.hazards !== false, events: options.events !== false, chaos: ['low','normal','high'].includes(options.chaos) ? options.chaos : 'normal', photoFinish: false, brawl: null,
            names: [],
            seeded: [],
            mode: 'automatic',
            groups: 0,
            luckyLosers: 0,
            settings: {},
            rounds: [],
            currentRound: 0,
            currentHeat: 0,
            champion: null,
            podium: [],
            results: [],
            phase: 'setup',
            muted: fast
        },
        customValues = [],
        runId = 0,
        scene = null,
        paused = false,
        audio = null,
        seed = 1,
        randState = 1,
        timer = null,
        crowd = null;
    const canvas = $('raceCanvas'),
        ctx = canvas.getContext('2d');

    function rand() {
        randState = (randState * 1664525 + 1013904223) >>> 0;
        return randState / 4294967296
    }

    function shuffleList(a) {
        a = [...a];
        for (let i = a.length - 1; i > 0; i--) {
            let j = Math.floor(rand() * (i + 1));
            [a[i], a[j]] = [a[j], a[i]]
        }
        return a
    }

    function toast(s) {
        $('toast').textContent = s;
        $('toast').hidden = false;
        setTimeout(() => $('toast').hidden = true, 2800)
    }

    function parseNames() {
        return [...new Set($('names').value.split(/[\n,\r]+/).map(x => x.trim()).filter(Boolean))].slice(0, 1000)
    }

    function sync() {
        let names = parseNames();
        state.names = names;
        ensureLooks(names);
        renderCustomize();
        state.seeded = state.seeded.filter(x => names.includes(x));
        names.forEach(x => {
            if (!state.seeded.includes(x)) state.seeded.push(x)
        });
        if (state.groups > Math.floor(names.length / 2)) state.groups = 0;
        if (state.mode === 'custom' && !validCustom()) {
            state.mode = 'automatic';
            customValues = [];
            toast('That custom plan no longer fits. Switched to Automatic.')
        }
        plan()
    }

    function autoValues(n) {
        if (n <= 3) return [];
        if (n <= 8) return n < 8 ? [2] : [];
        let count = n <= 32 ? 1 : n <= 80 ? 2 : 3,
            vals = [];
        for (let i = count; i > 0; i--) {
            let v = i === 1 ? 8 : 8 * Math.pow(2, Math.round(Math.log2(Math.pow(n / 8, (i - 1) / count))));
            v = Math.max(8, Math.min(n - 1, v));
            vals.push(v);
            n = v
        }
        return vals
    }

    function validCustom() {
        if (!customValues.length) return true;
        let n = state.names.length;
        for (let i = 0; i < customValues.length; i++) {
            let v = customValues[i],
                group = i === 0 && state.groups >= 2;
            if (!Number.isInteger(v) || v < 1 || (group ? v >= Math.floor(n / state.groups) : v >= n)) return false;
            n = (group ? v * state.groups : v) + Math.min(state.luckyLosers, n - (group ? v * state.groups : v));
            if (n < 1) return false
        }
        return true
    }

    function plan() {
        state.rounds = [];
        state.champion = null;
        state.podium = [];
        state.results = [];
        state.currentRound = 0;
        state.currentHeat = 0;
        let n = state.seeded.length;
        if (!n) {
            render();
            return
        }
        let slots = [...state.seeded],
            values = state.mode === 'custom' ? [...customValues] : autoValues(n);
        if (state.groups >= 2 && n > 3 && state.mode === 'automatic') {
            let target = autoValues(n)[0] || Math.min(8, n - 1),
                k = Math.max(1, Math.min(Math.floor(n / state.groups) - 1, Math.round(target / state.groups)));
            let next = k * state.groups + Math.min(state.luckyLosers, n - k * state.groups);
            values = [k, ...(next <= 8 + state.luckyLosers ? [] : autoValues(next))]
        } else if (state.mode === 'automatic' && state.luckyLosers) {
            values = [];
            let field = n;
            for (let guard = 0; guard < 10 && field > 3; guard++) {
                let v = autoValues(field)[0];
                if (v == null || v >= field) break;
                values.push(v);
                let next = v + Math.min(state.luckyLosers, field - v - 1);
                if (next >= field) break;
                field = next;
                if (field <= 8) break
            }
        }

        for (let ri = 0; ri <= values.length; ri++) {
            let final = ri === values.length,
                group = ri === 0 && state.groups >= 2 && !final,
                heats = [],
                next = [];
            let chunks = [];
            function evenChunks(list, parts) {
                let base = Math.floor(list.length / parts), extra = list.length % parts, pos = 0, out = [];
                for (let i = 0; i < parts; i++) {
                    let size = base + (i < extra ? 1 : 0);
                    out.push(list.slice(pos, pos + size));
                    pos += size;
                }
                return out;
            }
            const autoSplit = !final && !group && slots.length > HEAT_CAP;
            if (group) chunks = evenChunks(slots, state.groups);
            else if (autoSplit) chunks = evenChunks(slots, Math.ceil(slots.length / HEAT_CAP));
            else chunks = [slots];
            let label = final ? 'Final' : group || autoSplit ? (ri === 0 ? (group ? 'Group stage' : 'Opening heats') : (ri === values.length - 1 ? 'Semi-final' : ri === values.length - 2 ? 'Quarter-final' : `Round ${ri+1}`)) : ri === values.length - 1 ? 'Semi-final' : ri === values.length - 2 ? 'Quarter-final' : `Round ${ri+1}`;
            const totalAdvance = final ? slots.length : values[ri];
            let assigned = 0;
            chunks.forEach((racers, hi) => {
                let count;
                if (final) count = racers.length;
                else if (group) count = values[ri];
                else if (autoSplit) {
                    const leftParts = chunks.length - hi;
                    count = Math.max(1, Math.min(racers.length, Math.round((totalAdvance - assigned) / leftParts)));
                    assigned += count;
                } else count = values[ri];
                const bye = racers.length === 1;
                let heat = {
                    label: group ? `Group ${String.fromCharCode(65 + (hi % 26))}${hi>=26?hi-25:''}` : (autoSplit ? `${label} · Heat ${hi+1}` : label),
                    racers,
                    winners: [],
                    bye,
                    finished: false,
                    final,
                    advancerCount: count,
                    luckyLosers: []
                };
                heats.push(heat);
                if (!final)
                    for (let place = 1; place <= count; place++) next.push({
                        tbd: true,
                        fromRound: ri,
                        fromHeat: hi,
                        place
                    })
            });
            let losers = final ? 0 : Math.min(state.luckyLosers, slots.length - next.length);
            let round = {
                label,
                heats,
                final,
                advancerCount: final ? slots.length : values[ri],
                luckyLosers: [],
                luckyLoserCount: losers
            };
            state.rounds.push(round);
            for (let j = 0; j < losers; j++) next.push({
                tbd: true,
                fromRound: ri,
                fromHeat: -1,
                place: j + 1
            });
            slots = next
        }
        state.settings = {
            groups: state.groups,
            luckyLosers: state.luckyLosers,
            mode: state.mode
        };
        render()
    }

    function slotLabel(x) {
        if (typeof x === 'string') return x;
        if (x.fromHeat === -1) return `Lucky loser ${x.place}`;
        let h = state.rounds[x.fromRound].heats[x.fromHeat];
        return `${h.label} · place ${x.place}`
    }

    function renderOptions() {
        $('finalRace').classList.toggle('active', state.finalMode === 'race');
        $('finalBrawl').classList.toggle('active', state.finalMode === 'brawl');
        $('hazardsToggle').textContent = state.hazards ? 'On' : 'Off';
        $('eventsToggle').textContent = state.events ? 'On' : 'Off';
        $('chaosValue').textContent = state.chaos;
    }
    function saveOptions() {
        try { localStorage.setItem('knockout-duck-settings', JSON.stringify({finalMode:state.finalMode,hazards:state.hazards,events:state.events,chaos:state.chaos})); } catch (_) {}
        renderOptions();
    }
    function setFinalMode(v) { if (v === 'race' || v === 'brawl') state.finalMode = v; saveOptions(); }
    function setChaos(v) { state.chaos = ({1:'low',2:'normal',3:'high'})[v] || (['low','normal','high'].includes(v) ? v : 'normal'); saveOptions(); }
    $('finalRace').onclick = () => setFinalMode('race'); $('finalBrawl').onclick = () => setFinalMode('brawl');
    $('hazardsToggle').onclick = () => { state.hazards = !state.hazards; saveOptions(); };
    $('eventsToggle').onclick = () => { state.events = !state.events; saveOptions(); };
    $('chaosMinus').onclick = () => setChaos(Math.max(1, ['low','normal','high'].indexOf(state.chaos)));
    $('chaosPlus').onclick = () => setChaos(Math.min(3, ['low','normal','high'].indexOf(state.chaos)+2));
    function render() {
        renderOptions();
        $('nameCount').textContent = `${state.names.length} ducks`;
        $('startCount').textContent = state.names.length;
        $('groupsValue').textContent = state.groups;
        $('luckyValue').textContent = state.luckyLosers;
        $('automatic').classList.toggle('active', state.mode === 'automatic');
        $('custom').classList.toggle('active', state.mode === 'custom');
        $('addRound').hidden = state.mode !== 'custom';
        let heats = state.rounds.reduce((a, r) => a + r.heats.length, 0);
        let rc = state.rounds.length;
        $('planSummary').textContent = `${state.names.length} ducks · ${rc} round${rc===1?'':'s'} · about ${Math.max(1,Math.round(heats*36/60))} min`;
        $('roundsPlan').innerHTML = state.rounds.map((r, i) => {
            let n = r.heats.reduce((a, h) => a + h.racers.length, 0),
                group = i === 0 && state.groups >= 2 && !r.final,
                split = !r.final && r.heats.length > 1;
            return `<div class="plan-row ${r.final?'final':''}"><span class="num">${r.final?'★':i+1}</span><div class="plan-text"><strong>${esc(r.label.toUpperCase())}</strong><small>${r.final?'The race for first, second and third':group?`${state.groups} groups of ~${Math.ceil(n/state.groups)}. Top ${r.advancerCount} of each`:split?`${r.heats.length} heats · ${n} ducks · ${r.heats.reduce((a,h)=>a+h.advancerCount,0)} go through`:`${n} ducks · ${n-r.advancerCount} out`}${r.luckyLoserCount?` · +${r.luckyLoserCount} lucky loser${r.luckyLoserCount===1?'':'s'}`:''}</small></div>${!r.final?`<div class="stepper"><button data-change="${i},-1">−</button><span>${r.advancerCount}</span><button data-change="${i},1">+</button></div>${state.mode==='custom'?`<button class="remove-round" data-remove="${i}" aria-label="Remove round">×</button>`:''}`:`<b>${r.advancerCount}</b>`}</div>`
        }).join('');
        renderBracket()
    }

    function heatContains(h, name) {
        return (h.racers || []).some(x => x === name) || (h.winners || []).includes(name) || (h.order || []).some(o => o.name === name);
    }
    function findDuckHeats(name) {
        const hits = [];
        if (!name) return hits;
        const q = name.toLowerCase();
        state.rounds.forEach((r, ri) => r.heats.forEach((h, hi) => {
            const names = h.racers.filter(x => typeof x === 'string');
            const match = names.find(n => n.toLowerCase() === q || n.toLowerCase().includes(q));
            if (match) hits.push({ri, hi, name: match, label: h.label});
        }));
        return hits;
    }
    function renderBracket() {
        const el = $('bracket');
        if (!el) return;
        const compact = state.rounds.some(r => r.heats.length > 3 || r.heats.reduce((a, h) => a + h.racers.length, 0) > 32);
        const toolbar = `<div class="bracket-toolbar"><input id="findDuck" placeholder="Find my duck" value="${esc(findQuery)}" aria-label="Find my duck"><button type="button" id="findDuckBtn" class="secondary">Find</button><span id="findDuckStatus" class="hint"></span></div>`;
        if (!compact) {
            el.innerHTML = toolbar + `<div class="tree"><svg class="tree-lines"></svg><div class="tree-columns">${state.rounds.map((r,ri)=>`<div class="round"><div class="round-title">${esc(r.label.toUpperCase())}${r.luckyLoserCount?` · +${r.luckyLoserCount} LUCKY`:''}</div><div class="round-heats">${r.heats.map((h,hi)=>`<div class="heat-node ${state.phase!=='setup'&&state.currentRound===ri&&state.currentHeat===hi?'current':''} ${findName&&heatContains(h,findName)?'found':''}" data-r="${ri}" data-h="${hi}"><div class="heat-title">${esc(h.label)} <span>${h.bye?'BYE':h.finished?'COMPLETE':''}</span></div>${h.racers.map(x=>`<div class="entrant ${h.finished?(h.winners.includes(x)?'winner':'out'):''} ${x===findName?'is-me':''}">${typeof x === 'string' ? duckCanvas(x) : ''}<span>${esc(slotLabel(x))}</span></div>`).join('')}</div>`).join('')}</div></div>`).join('')}<div class="round"><div class="round-title">CHAMPION</div><div class="champ-slot">${state.champion ? duckCanvas(state.champion) : ''}${esc(state.champion||'Awaiting winner')}</div></div></div></div>`;
            const tree = el.querySelector('.tree'), svg = tree.querySelector('svg'), box = tree.getBoundingClientRect();
            svg.setAttribute('width', tree.scrollWidth);
            svg.setAttribute('height', tree.scrollHeight);
            let paths = '';
            state.rounds.forEach((r, ri) => r.heats.forEach((h, hi) => {
                const a = tree.querySelector(`[data-r="${ri}"][data-h="${hi}"]`);
                const b = ri === state.rounds.length - 1 ? tree.querySelector('.champ-slot') : tree.querySelector(`[data-r="${ri+1}"][data-h="0"]`);
                if (a && b) {
                    const x = a.getBoundingClientRect(), y = b.getBoundingClientRect();
                    const x1 = x.right - box.left, y1 = x.top - box.top + x.height / 2;
                    const x2 = y.left - box.left, y2 = y.top - box.top + y.height / 2, m = (x1 + x2) / 2;
                    paths += `<path d="M${x1} ${y1} H${m} V${y2} H${x2}"/>`;
                }
            }));
            svg.innerHTML = paths;
        } else {
            const open = state.openHeat || {ri: state.currentRound, hi: state.currentHeat};
            const detail = (state.rounds[open.ri] && state.rounds[open.ri].heats[open.hi]) ? state.rounds[open.ri].heats[open.hi] : null;
            el.innerHTML = toolbar + `<div class="bracket-overview">${state.rounds.map((r,ri)=>`<section class="round-overview"><div class="round-title">${esc(r.label.toUpperCase())} · ${r.heats.length} heat${r.heats.length===1?'':'s'}${r.luckyLoserCount?` · +${r.luckyLoserCount} lucky`:''}</div><div class="heat-chips">${r.heats.map((h,hi)=>`<button type="button" class="heat-chip ${state.currentRound===ri&&state.currentHeat===hi?'current':''} ${open.ri===ri&&open.hi===hi?'open':''} ${findName&&heatContains(h,findName)?'found':''}" data-r="${ri}" data-h="${hi}"><strong>${esc(h.label.replace(r.label+' · ',''))}</strong><span>${h.racers.length} ducks${h.finished?' · done':h.bye?' · bye':''}</span></button>`).join('')}</div></section>`).join('')}<section class="round-overview"><div class="round-title">CHAMPION</div><div class="champ-slot">${state.champion ? duckCanvas(state.champion) : ''}${esc(state.champion||'Awaiting winner')}</div></section></div><div id="heatDetail" class="heat-detail">${detail?`<div class="heat-title">${esc(detail.label)} · ${detail.racers.length} ducks</div>${detail.racers.map(x=>`<div class="entrant ${detail.finished&&typeof x==='string'?(detail.winners.includes(x)?'winner':'out'):''} ${x===findName?'is-me':''}">${typeof x==='string'?duckCanvas(x):''}<span>${esc(slotLabel(x))}</span></div>`).join('')}`:''}</div>`;
            el.querySelectorAll('.heat-chip').forEach(btn => btn.onclick = () => { state.openHeat = {ri:+btn.dataset.r, hi:+btn.dataset.h}; renderBracket(); });
        }
        paintDucks(el);
        const runFind = () => {
            findQuery = $('findDuck').value.trim();
            const hits = findDuckHeats(findQuery);
            findName = hits[0] ? hits[0].name : findQuery;
            if (hits[0]) state.openHeat = {ri: hits[0].ri, hi: hits[0].hi};
            renderBracket();
            const status = $('findDuckStatus');
            if (status) status.textContent = hits.length ? `Found ${hits[0].name} in ${hits[0].label}${hits.length>1?` · ${hits.length} heats`:''}` : (findQuery ? 'No match' : '');
            const found = el.querySelector('.found, .is-me');
            if (found) found.scrollIntoView({block:'nearest', inline:'nearest', behavior:'smooth'});
        };
        if ($('findDuckBtn')) $('findDuckBtn').onclick = runFind;
        if ($('findDuck')) $('findDuck').onkeydown = e => { if (e.key === 'Enter') runFind(); };
        if (findName) {
            const found = el.querySelector('.found, .is-me');
            if (found) found.classList.add('found');
        }
    }

    function resolve() {
        state.rounds.forEach(r => r.heats.forEach(h => {
            h.racers = h.racers.map(x => {
                if (typeof x === 'string') return x;
                let round = state.rounds[x.fromRound];
                return (x.fromHeat === -1 ? round.luckyLosers[x.place - 1] : round.heats[x.fromHeat].winners[x.place - 1]) || x
            })
        }))
    }

    function quack() {
        sound(380, .08, 'square');
        setTimeout(() => sound(260, .14, 'square'), 70)
    }

    function whistle() {
        if (state.muted) return;
        try {
            audio = audio || new(window.AudioContext || window.webkitAudioContext)();
            if (audio.state === 'suspended') audio.resume();
            let o = audio.createOscillator(),
                g = audio.createGain();
            o.type = 'sine';
            o.frequency.setValueAtTime(1400, audio.currentTime);
            o.frequency.exponentialRampToValueAtTime(2200, audio.currentTime + .18);
            o.frequency.exponentialRampToValueAtTime(1600, audio.currentTime + .4);
            g.gain.setValueAtTime(.045, audio.currentTime);
            g.gain.exponentialRampToValueAtTime(.001, audio.currentTime + .45);
            o.connect(g).connect(audio.destination);
            o.start();
            o.stop(audio.currentTime + .45)
        } catch (e) {}
    }

    function sound(freq = 700, duration = .12, type = 'sine') {
        if (state.muted) return;
        try {
            audio = audio || new(window.AudioContext || window.webkitAudioContext)();
            if (audio.state === 'suspended') audio.resume();
            let o = audio.createOscillator(),
                g = audio.createGain();
            o.type = type;
            o.frequency.value = freq;
            g.gain.setValueAtTime(.035, audio.currentTime);
            g.gain.exponentialRampToValueAtTime(.001, audio.currentTime + duration);
            o.connect(g).connect(audio.destination);
            o.start();
            o.stop(audio.currentTime + duration)
        } catch (e) {}
    }

    function stopCrowd() {
        if (crowd) {
            try {
                crowd.stop()
            } catch (e) {}
            crowd = null
        }
    }

    function startCrowd() {
        stopCrowd();
        if (state.muted) return;
        try {
            audio = audio || new(window.AudioContext || window.webkitAudioContext)();
            let buffer = audio.createBuffer(1, audio.sampleRate * 2, audio.sampleRate),
                data = buffer.getChannelData(0);
            for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * .15;
            let source = audio.createBufferSource(),
                filter = audio.createBiquadFilter(),
                gain = audio.createGain();
            source.buffer = buffer;
            source.loop = true;
            filter.type = 'lowpass';
            filter.frequency.value = 400;
            gain.gain.value = .035;
            source.connect(filter).connect(gain).connect(audio.destination);
            source.start();
            crowd = source
        } catch (e) {}
    }

    function wait(ms, fn) {
        let left = ms,
            last = performance.now(),
            id = runId;

        function tick(now) {
            if (id !== runId) return;
            if (!paused) left -= now - last;
            last = now;
            if (left <= 0) fn();
            else timer = requestAnimationFrame(tick)
        }
        timer = requestAnimationFrame(tick)
    }

    function ensureRaceChrome() {
        const box = $('standingsBox');
        if (box && !$('standingsSearch')) {
            const tools = document.createElement('div');
            tools.className = 'standings-tools';
            tools.innerHTML = `<input id="standingsSearch" placeholder="Find a duck" aria-label="Search standings"><button type="button" id="followBtn" class="secondary">Follow my duck</button>`;
            box.insertBefore(tools, $('standings'));
            $('standingsSearch').oninput = e => { state.standingsQuery = e.target.value; };
            $('followBtn').onclick = () => {
                if (!viewerName) return;
                followName = followName === viewerName ? 'leader' : viewerName;
                $('followBtn').textContent = followName === viewerName ? 'Following you' : 'Follow my duck';
            };
        }
    }
    function setup() {

        stopCrowd();
        runId++;
        paused = false;
        state.phase = 'setup';
        $('game').hidden = true;
        $('lobby').hidden = true;
        $('setup').hidden = false;
        $('bracket').parentNode !== $('bracketSection') && document.querySelector('.setup .bracket-section').appendChild($('bracket'));
        plan();
        window.scrollTo(0, 0)
    }

    function start() {
        if (!state.names.length) {
            $('error').textContent = 'Add at least one duck to start.';
            return false
        }
        runId++;
        paused = false;
        plan();
        if (!fast) { state.phase='lobby'; lobby.selected=state.names[0]; lobby.ready=Object.create(null); $('setup').hidden=true; $('game').hidden=true; $('lobby').hidden=false; renderCustomize(); window.scrollTo(0,0); return true; }
        return startFromLobby();
    }
    function startFromLobby(opts) {
        if (!state.names.length) return false;
        if (!fast && !opts?.keepLooks) randomizeUnready();
        runId++; paused=false; randState=seed; plan();
        $('lobby').hidden = true;
        $('setup').hidden = true;
        $('game').hidden = false;
        $('gameBracketHost').appendChild($('bracket'));
        $('gameTitle').textContent = state.title;
        $('championPanel').hidden = true;
        $('resultsPanel').hidden = true;
        resizeCanvas();
        if (state.groups >= 2 && state.rounds.length > 1) drawOverlay();
        else prepareHeat(hubMode);
        window.scrollTo(0, 0);
        return true
    }

    function drawOverlay() {
        state.phase = 'draw';
        let round = state.rounds[0];
        $('overlay').hidden = false;
        $('overlayContent').innerHTML = `<h2>THE DRAW</h2><p>${state.groups} groups · The top ${round.advancerCount} of each go through</p><div class="draw-groups">${round.heats.map(h=>`<div class="draw-group"><strong>${esc(h.label)}</strong>${h.racers.map(n=>`<div>${duckCanvas(n)}${esc(n)}</div>`).join('')}</div>`).join('')}</div>${nextStrip(round.heats[0])}<button class="primary" id="overlayTimer">STARTING IN ${fast?0:4}</button><div class="overlay-actions"><button id="overlayPause" class="secondary">Pause</button><button id="overlaySetup" class="secondary">Setup</button></div>`;
        paintDucks($('overlayContent'));
        overlayCountdown(fast ? 150 : 4000, () => prepareHeat(true))
    }

    function nextStrip(h) {
        let r = state.rounds[state.currentRound];
        return `<div class="next-strip"><strong>NEXT: ${esc(h.label.toUpperCase())}</strong><br><small>${r.label==='Group stage'?`Group ${state.currentHeat+1} of ${r.heats.length}`:`Round ${state.currentRound+1} of ${state.rounds.length}`} · ${h.racers.length} ducks · ${h.final?'The race for the podium':`Top ${h.advancerCount} go through`}</small></div>`
    }

    function overlayCountdown(ms, done) {
        if (hubCatchUp > 0) {
            const seconds = ms / 1000;
            if (hubCatchUp >= seconds) { hubCatchUp -= seconds; done(); return; }
        }
        $('overlayPause').onclick = () => {
            paused = !paused;
            $('overlayPause').textContent = paused ? 'Resume' : 'Pause'
        };
        $('overlaySetup').onclick = setup;
        let remaining = ms,
            last = performance.now(),
            id = runId;

        function tick(t) {
            if (id !== runId) return;
            if (!paused) remaining -= t - last;
            last = t;
            if ($('overlayTimer')) $('overlayTimer').textContent = `STARTING IN ${Math.max(0,Math.ceil(remaining/1000))}`;
            if (remaining <= 0) done();
            else requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
    }

    function prepareHeat(auto) {
        resolve();
        let round = state.rounds[state.currentRound],
            heat = round.heats[state.currentHeat];
        if (!heat) return;
        if (heat.bye || heat.racers.length <= 1) {
            let name = typeof heat.racers[0] === 'string' ? heat.racers[0] : null;
            if (name) {
                scene = {
                    racers: [{
                        name,
                        i: 0,
                        progress: 600,
                        finish: 0,
                        duration: 0,
                        phase: 0
                    }],
                    camera: 0,
                    heat,
                    round
                };
                finishHeat(scene.racers);
                return
            }
        }
        if (heat.final && state.finalMode === 'brawl') { brawlIntro(heat, round); return; }
        state.brawl = null;
        state.phase = 'countdown';
        scene = {
            racers: heat.racers.map((name, i) => ({
                name,
                i,
                progress: 0,
                speed: .95 + rand() * .1,
                phase: rand() * 6,
                finish: null,
                duration: 33 + rand() * 5
            })),
            camera: 0,
            heat,
            round, hazards: state.hazards && !fast ? Array.from({length: ({low:3,normal:5,high:8})[state.chaos]}, (_, i) => ({type:['whirlpool','log','fish'][i%3], m:70 + i * 470 / ({low:3,normal:5,high:8})[state.chaos] + rand()*25, lane:rand(), hit:{}})) : [], history: [], event:null, eventCount:0, nextEvent: 8 + rand()*6
        };
        $('overlay').hidden = true;
        $('hud').hidden = true;
        $('standingsBox').hidden = true;
        resizeCanvas();
        renderBracket();
        if (auto || fast) countdown();
        else {
            $('overlay').hidden = false;
            $('overlayContent').innerHTML = `<h2>START THE RACE</h2><p>${esc(heat.label)} · ${heat.racers.length} ducks ${heat.final?'· The race for the podium':`· Top ${heat.advancerCount} go through`}</p><button class="primary" id="raceNow">START THE RACE</button><p>Press Ctrl + Enter to start</p><div class="overlay-actions"><button class="secondary" id="dockShuffle">Shuffle</button><button class="secondary" id="dockSetup">Setup</button></div>`;
            $('raceNow').onclick = countdown;
            $('dockShuffle').onclick = () => {
                state.seeded = shuffleList(state.seeded);
                plan();
                prepareHeat(false)
            };
            $('dockSetup').onclick = setup
        }
    }

    function countdown() {
        $('overlay').hidden = true;
        $('countdown').hidden = false;
        state.phase = 'countdown';
        let step = 3;

        function next() {
            if (hubCatchUp >= 1) {
                hubCatchUp = Math.max(0, hubCatchUp - 3);
                $('countdown').hidden = true;
                beginRace();
                return;
            }
            if (step <= 0) {
                $('countdown').hidden = true;
                beginRace();
                return
            }
            $('countdown').textContent = step--;
            sound(550 + step * 90);
            wait(fast ? 35 : 1000, next)
        }
        next()
    }

    function cheer(name) {
        if (fast || state.phase !== 'racing' || paused || !scene || !cheerEnabled) return false;
        if (viewerName && name !== viewerName) return false;
        const r = scene.racers.find(x => x.name === name);
        if (!r || r.finish !== null || (r.coolUntil || 0) > scene.seconds) return false;
        r.cheerUntil = scene.seconds + .7; r.coolUntil = scene.seconds + 10;
        sound(720, .12, 'triangle'); return true;
    }
    $('standings').addEventListener('click', e => { const button = e.target.closest('[data-cheer]'); if (button) cheer(button.dataset.cheer); });
    function stepDucks(local, dt, elapsed) {
        local.racers.forEach(r => {
            if (r.finish !== null) return;
            let modifier = 1 + .025*Math.sin(elapsed*.8+r.phase) + ((r.cheerUntil||0)>elapsed ? .18 : 0);
            if (local.event) modifier *= local.event.name === 'TAILWIND' ? 1.07 : local.event.name === 'HEAD CURRENT' ? .94 : (r.i%2 ? .97 : 1.02);
            (local.hazards||[]).forEach(h => { if (Math.abs(r.progress-h.m)<5 && Math.abs((r.i+1)/(local.racers.length+1)-h.lane)<.2) { if (h.type === 'whirlpool') modifier *= .83; else if (!h.hit[r.name]) { h.hit[r.name]=true; r.progress=Math.max(0,r.progress-(h.type==='log'?2.2:1.4)); r.slowUntil=elapsed+1; } } });
            if ((r.slowUntil||0)>elapsed) modifier *= .78;
            const before = r.progress, distance = 600/r.duration * dt * modifier; r.progress = Math.min(600, r.progress + distance);
            if (r.progress >= 600) { r.finish = +(elapsed - dt + dt*(600-before)/Math.max(.001,distance)).toFixed(2); quack(); }
        });
    }
    function beginRace() {
        state.phase = 'racing'; state.photoFinish = false; scene.heat.photoFinish = false;
        startCrowd(); whistle(); $('hud').hidden = false; $('standingsBox').hidden = false;
        let id = runId, last = null, elapsed = 0, local = scene, recorded = 0, photoChecked = false;
        if (hubCatchUp > 0) {
            let left = hubCatchUp;
            hubCatchUp = 0;
            while (left > 0 && local.racers.some(r => r.finish === null)) {
                const dt = Math.min(0.05, left);
                left -= dt;
                elapsed += dt;
                local.seconds = elapsed;
                if (state.events && local.eventCount < 2 && elapsed >= local.nextEvent) {
                    local.event = {name: randomItem(['TAILWIND','HEAD CURRENT','CROSSING FLOCK']), until:elapsed+2.7}; local.eventCount++; local.nextEvent = elapsed + 11 + rand()*6;
                }
                if (local.event && elapsed > local.event.until) local.event = null;
                stepDucks(local, dt, elapsed);
            }
        }
        function frame(t) {
            if (id !== runId || scene !== local) return;
            if (last === null) last = t;
            let dt = Math.min(t-last,100)/1000; last = t;
            if (!paused) {
                dt *= fast ? 55 : 1; elapsed += dt; local.seconds = elapsed;
                if (state.events && !fast && local.eventCount < 2 && elapsed >= local.nextEvent) {
                    local.event = {name: randomItem(['TAILWIND','HEAD CURRENT','CROSSING FLOCK']), until:elapsed+2.7}; local.eventCount++; local.nextEvent = elapsed + 11 + rand()*6;
                }
                if (local.event && elapsed > local.event.until) local.event = null;
                $('eventBanner').hidden = !local.event; $('eventBanner').textContent = local.event ? local.event.name : '';
                stepDucks(local, dt, elapsed);
                if (elapsed-recorded >= .04) { local.history.push({elapsed,camera:local.camera,progress:local.racers.map(r=>r.progress)}); while(local.history.length && elapsed-local.history[0].elapsed>3) local.history.shift(); recorded=elapsed; }
            }
            let ordered = [...local.racers].sort((a,b) => (a.finish!==null && b.finish!==null ? a.finish-b.finish : b.progress-a.progress));
            const follow = (followName && local.racers.find(r => r.name === followName)) || (viewerName && followName !== 'leader' && local.racers.find(r => r.name === viewerName)) || ordered[0];
                local.camera += ((follow ? follow.progress : ordered[0].progress) - local.camera) * .07;
                const now = t;
                perf.frames++;
                if (!perf.last) perf.last = now;
                if (now - perf.last >= 500) { perf.fps = +(perf.frames * 1000 / (now - perf.last)).toFixed(1); perf.frames = 0; perf.last = now; }
                const t0 = performance.now();
                drawScene(local, t);
                perf.lastMs = +(performance.now() - t0).toFixed(2);
            $('elapsed').textContent = elapsed.toFixed(1); $('leader').textContent = `#1 · ${ordered[0].name}`; $('remaining').textContent = `${Math.max(0,Math.ceil(600-ordered[0].progress))} m to go`;
            let h=local.heat, r=local.round, finished=local.racers.filter(x=>x.finish!==null).length;
            $('raceRule').textContent = h.final ? `FINAL · The race for the podium · ${h.racers.length} ducks` : `${h.label.toUpperCase()} · Top ${h.advancerCount} go through · ${Math.min(finished,h.advancerCount)}/${h.advancerCount}`;
            $('track').innerHTML = `<span>START</span><span>FINISH</span>`+local.racers.map(x=>`<span class="track-dot" style="left:${Math.min(98,x.progress/6)}%;background:${lookFor(x.name).body}"></span>`).join('');
            $('standCount').textContent = `${local.racers.length} DUCKS`;
            const TOP = 8;
                const wanted = new Set();
                ordered.forEach((x, i) => {
                    if (i < TOP) wanted.add(i);
                    if (!h.final && i === h.advancerCount - 1) wanted.add(i);
                    if (viewerName && x.name === viewerName) wanted.add(i);
                });
                const q = (state.standingsQuery || '').toLowerCase();
                let rows = [...wanted].sort((a, b) => a - b).map(i => ({x: ordered[i], i}));
                if (q) rows = ordered.map((x, i) => ({x, i})).filter(({x}) => x.name.toLowerCase().includes(q)).slice(0, 12);
                if ($('standCount')) $('standCount').textContent = `${ordered.filter(r=>r.finish!==null).length}/${ordered.length}`;
                if ($('followBtn')) $('followBtn').textContent = followName && followName !== 'leader' ? 'Following you' : 'Follow my duck';
                $('standings').innerHTML = rows.map(({x,i}) => {
                    const cutoff = !h.final && i === h.advancerCount - 1;
                    const isYou = viewerName && x.name === viewerName;
                    const canCheer = !fast && cheerEnabled && (!viewerName || isYou);
                    return `<li class="${cutoff?'cutoff':''} ${isYou?'is-you':''}"><b>${i+1}</b><i style="background:${lookFor(x.name).body}"></i>${duckCanvas(x.name)}<span>${esc(x.name)}${isYou?' · you':''}</span><small>${i===0?`${Math.ceil(600-x.progress)}m`:`−${(ordered[0].progress-x.progress).toFixed(1)}m`}</small>${canCheer?`<button class="cheer" data-cheer="${esc(x.name)}" ${x.finish!==null||(x.coolUntil||0)>elapsed?'disabled':''}>${(x.coolUntil||0)>elapsed?Math.ceil(x.coolUntil-elapsed)+'s':'Cheer'}</button>`:''}</li>`;
                }).join('');
                paintDucks($('standings'));
            if (!photoChecked && finished && ordered.length>1) {
                photoChecked=true;
                if (!fast && 600-ordered[1].progress <= 2.5) { state.photoFinish=h.photoFinish=true; photoReplay(local, elapsed, id); return; }
            }
            if (finished === local.racers.length) { finishHeat(ordered); return; }
            requestAnimationFrame(frame);
        } requestAnimationFrame(frame);
    }
    function photoReplay(local, elapsed, id) {
        state.phase='photo-finish'; $('eventBanner').hidden=false; $('eventBanner').textContent='PHOTO FINISH';
        const frames=local.history.slice(), final=local.racers.map(r=>({progress:r.progress,finish:r.finish})); let start=null;
        function replay(t) {
            if(id!==runId || scene!==local) return; if(start===null) start=t;
            let target=(frames[0]?.elapsed||elapsed)+(t-start)/1000*.3;
            let f=frames.find(x=>x.elapsed>=target);
            if(f) { local.camera=f.camera; local.racers.forEach((r,i)=>r.progress=f.progress[i]); drawScene(local,t); requestAnimationFrame(replay); return; }
            local.racers.forEach((r,i)=>{ r.progress=final[i].progress; r.finish=final[i].finish; if(r.finish===null) r.finish=+(elapsed+(600-r.progress)/(600/r.duration)).toFixed(2); r.progress=600; });
            const ordered=[...local.racers].sort((a,b)=>a.finish-b.finish); $('eventBanner').textContent=`PHOTO FINISH · ${ordered[0].name} WINS`;
            wait(1200,()=>{ $('eventBanner').hidden=true; finishHeat(ordered); });
        } requestAnimationFrame(replay);
    }

    function setSeats() {} // Compatibility: all finalists are automatic.
    function setAllCpu() {}
    function brawlIntro(heat, round) {
        state.phase='brawl-intro'; state.photoFinish=false; heat.photoFinish=false; heat.brawl=true;
        scene={heat,round,racers:[],camera:0}; state.brawl={phase:'intro',alive:heat.racers.length,powerups:[],remaining:heat.racers.length};
        $('hud').hidden=true; $('standingsBox').hidden=true; $('overlay').hidden=false;
        $('overlayContent').innerHTML='<h2>BATHTUB BRAWL</h2><p>The ducks fight in the tub. Last one in wins.</p><div id="brawlCountdown" class="brawl-countdown">3</div>';
        const id=runId, startTime=performance.now(), duration=fast?50:3000;
        function tick(t) { if(id!==runId || state.phase!=='brawl-intro') return; let left=duration-(t-startTime); $('brawlCountdown').textContent=String(Math.max(1,Math.ceil(left/(duration/3)))); if(left<=0) startBrawl(); else requestAnimationFrame(tick); }
        requestAnimationFrame(tick);
    }
    function persona(name) { let h=2166136261; for (const c of name) { h^=c.codePointAt(0); h=Math.imul(h,16777619); } return ['aggressive','sneaky','tank','speedy','show-off'][(h>>>0)%5]; }
    function brawlCall(text) { $('eventBanner').textContent=text; $('eventBanner').hidden=false; if(scene?.brawl) scene.brawl.bannerUntil=scene.brawl.time+2; }
    function startBrawl() {
        if(state.phase!=='brawl-intro') return false;
        state.phase='brawl'; $('overlay').hidden=true; $('championPanel').hidden=true; $('hud').hidden=false; $('standingsBox').hidden=true;
        const local=scene, id=runId, n=local.heat.racers.length;
        local.racers=local.heat.racers.map((name,i)=>({name,i,x:Math.cos(i*6.283/n)*.48,y:Math.sin(i*6.283/n)*.48,vx:0,vy:0,alive:true,dash:0,boost:0,shield:false,big:false,phase:i,persona:persona(name)}));
        local.brawl={time:0,radius:1,powerups:[],effects:[],out:[],nextPower:1};
        state.brawl={phase:'playing',alive:n,powerups:[],remaining:n,personas:Object.fromEntries(local.racers.map(r=>[r.name,r.persona])),finalKnockout:false}; $('eventBanner').hidden=true;
        let last=null;
        function frame(t) {
            if(id!==runId || scene!==local || state.phase!=='brawl') return;
            if(last===null) last=t; let dt=Math.min(.05,(t-last)/1000)*(fast?7:1); last=t;
            if(!paused && !local.brawl.finalFall) updateBrawl(local,dt);
            if(local.brawl.finalFall) { local.brawl.finalFall.x+=local.brawl.finalFall.vx*dt*.3; local.brawl.finalFall.y+=local.brawl.finalFall.vy*dt*.3; }
            drawBrawl();
            let b=local.brawl; $('elapsed').textContent=b.time.toFixed(1); $('leader').textContent='BATHTUB BRAWL'; $('remaining').textContent=`${state.brawl.alive} ducks remaining`; $('raceRule').textContent=b.radius<.65?'THE WATER IS SHRINKING!':'Stay in the water · Last duck wins'; $('track').innerHTML='';
            if(state.brawl.alive<=1 && !b.finalFall) { b.finalFall=b.out[b.out.length-1]||null; state.brawl.phase='slowmo'; state.brawl.finalKnockout=true; brawlCall('FINAL KNOCKOUT!'); wait(fast?50:2000,()=>{ $('eventBanner').textContent='LAST ONE STANDING!'; endBrawl(local); }); }  requestAnimationFrame(frame);
        } requestAnimationFrame(frame); return true;
    }
    function updateBrawl(s,dt) {
        let b=s.brawl; b.time+=dt; b.radius=Math.max(.02,1-b.time*(fast?.05:({low:.02,normal:.025,high:.035})[state.chaos]));
        if(b.time>b.nextPower && b.powerups.length<3) { let angle=rand()*6.283, dist=Math.sqrt(rand())*b.radius*.7; b.powerups.push({x:Math.cos(angle)*dist,y:Math.sin(angle)*dist,type:randomItem(['Soap','Vortex','Shield','Big bump','Bubble blast','Speed boost'])}); b.nextPower=b.time+3+rand()*3; }
        b.effects=b.effects.filter(e=>e.until>b.time);
        let alive=s.racers.filter(r=>r.alive);
        alive.forEach(r=>{
            let dx=0,dy=0,dash=false, distance=Math.hypot(r.x,r.y), edge=distance/b.radius;
            const rival=alive.filter(o=>o!==r).sort((a,z)=>Math.hypot(a.x-r.x,a.y-r.y)-Math.hypot(z.x-r.x,z.y-r.y))[0];
            const pickups=[...b.powerups].sort ( (a,z)=>Math.hypot(a.x-r.x,a.y-r.y)-Math.hypot(z.x-r.x,z.y-r.y));
            const target=pickups.find(p=>Math.hypot(p.x-r.x,p.y-r.y)<(r.persona==='sneaky'||r.persona==='show-off'?.8:.55));
            let centerWeight=edge>.7?3.5:edge>.45?1.3:.25; dx=-r.x*centerWeight; dy=-r.y*centerWeight;
            if(target) { let weight=r.persona==='sneaky'||r.persona==='show-off'?2:1.3; if(r.persona==='speedy' && /Soap|Speed/.test(target.type)) weight=2.4; dx+=(target.x-r.x)*weight; dy+=(target.y-r.y)*weight; }
            if(rival) { let rx=rival.x-r.x, ry=rival.y-r.y, d=Math.hypot(rx,ry), weight=r.persona==='aggressive'?1.4:r.persona==='sneaky'&&alive.length>3?.15:.7; dx+=rx*weight; dy+=ry*weight; if(r.persona==='sneaky' && alive.length>3) {dx-=ry*.4;dy+=rx*.4;} let projected=Math.hypot(r.x+rx/(d||1)*.25,r.y+ry/(d||1)*.25); dash=d<.3 && projected<b.radius*.8 && edge<.72 && rand()<(r.persona==='aggressive'?.12:r.persona==='tank'?.025:.07); }
            let len=Math.hypot(dx,dy); if(len>1){dx/=len;dy/=len;} let accel=(r.boost>b.time?1.15:.8)*(r.persona==='speedy'?1.12:r.persona==='tank'?.9:1)*(fast?1.5:1); r.vx+=dx*accel*dt; r.vy+=dy*accel*dt; let friction=Math.exp(-1.6*dt); r.vx*=friction;r.vy*=friction;
            if(dash && b.time>=r.dash && len>.1) {r.vx+=dx/len*.65;r.vy+=dy/len*.65;r.dash=b.time+(r.persona==='aggressive'?1.15:r.persona==='tank'?2:1.5)+rand()*.5;r.dashing=b.time+.35; if(r.soap>b.time) { brawlCall('SOAP SLICK!'); b.effects.push({type:'slick',x:r.x-dx*.08,y:r.y-dy*.08,until:b.time+5,owner:r.name}); }}
            r.x+=r.vx*dt;r.y+=r.vy*dt;
            b.effects.forEach(e=>{let d=Math.hypot(e.x-r.x,e.y-r.y);if(d<.22&&e.owner!==r.name){if(e.type==='vortex'){r.vx+=(e.x-r.x)*dt*1.8;r.vy+=(e.y-r.y)*dt*1.8;}else if(d<.1){r.vx*=1.03;r.vy*=1.03;}}});
            b.powerups=b.powerups.filter(p=>{if(Math.hypot(p.x-r.x,p.y-r.y)>.1)return true; r.flash=p.type;r.flashUntil=b.time+2; brawlCall(`${r.name} · ${p.type.toUpperCase()}!`); sound(900,.08); if(p.type==='Soap'){r.boost=b.time+6;r.soap=b.time+6;} if(p.type==='Speed boost')r.boost=b.time+6; if(p.type==='Shield')r.shield=true; if(p.type==='Big bump')r.big=true; if(p.type==='Vortex')b.effects.push({type:'vortex',x:r.x,y:r.y,until:b.time+5,owner:r.name}); if(p.type==='Bubble blast')alive.forEach(o=>{let d=Math.hypot(o.x-r.x,o.y-r.y);if(o!==r&&d<.35&&d>0){o.vx+=(o.x-r.x)/d*.5;o.vy+=(o.y-r.y)/d*.5;}}); return false;});
        });
        for(let i=0;i<alive.length;i++) for(let j=i+1;j<alive.length;j++){let a=alive[i],c=alive[j],dx=c.x-a.x,dy=c.y-a.y,d=Math.hypot(dx,dy);if(d<.12){dx/=d||1;dy/=d||1;let push=.18+(a.dashing>b.time?.45:0)+(c.dashing>b.time?.45:0)+(a.big&&a.dashing>b.time?.35:0)+(c.big&&c.dashing>b.time?.35:0); if(!a.shield){a.vx-=dx*push*(a.persona==='tank'?.8:1)*(c.persona==='speedy'?.9:1);a.vy-=dy*push*(a.persona==='tank'?.8:1)*(c.persona==='speedy'?.9:1);}else a.shield=false;if(!c.shield){c.vx+=dx*push*(c.persona==='tank'?.8:1)*(a.persona==='speedy'?.9:1);c.vy+=dy*push*(c.persona==='tank'?.8:1)*(a.persona==='speedy'?.9:1);}else c.shield=false;a.big=false;c.big=false;a.x-=dx*.015;c.x+=dx*.015;sound(170,.04);}}
        let fallen=alive.filter(r=>Math.hypot(r.x,r.y)>b.radius).sort((a,c)=>Math.hypot(c.x,c.y)-Math.hypot(a.x,a.y));
        if(fallen.length===alive.length) fallen.pop();
        fallen.forEach(r=>{r.alive=false;r.finish=+b.time.toFixed(2);b.out.push(r);brawlCall(`${r.name} KNOCKED OUT!`);sound(230,.13,'triangle');});
        state.brawl.alive=state.brawl.remaining=s.racers.filter(r=>r.alive).length;state.brawl.powerups=b.powerups.map(p=>p.type); if(alive.length>2 && state.brawl.alive===2) brawlCall('FINAL 2!'); if(b.bannerUntil && b.time>b.bannerUntil) $('eventBanner').hidden=true;
    }
    function drawBrawl() {
        if(!scene?.brawl)return; let w=canvas.clientWidth,h=canvas.clientHeight,b=scene.brawl,cx=w/2,cy=h*.54,rx=Math.min(w*.4,h*.65),ry=Math.min(h*.35,w*.29);
        ctx.clearRect(0,0,w,h);ctx.fillStyle='#d5e5e2';ctx.fillRect(0,0,w,h);ctx.strokeStyle='#b7ceca';for(let x=0;x<w;x+=65){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,h);ctx.stroke();}for(let y=0;y<h;y+=65){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(w,y);ctx.stroke();}
        ctx.fillStyle='#f7f6ec';ctx.beginPath();ctx.ellipse(cx,cy,rx+24,ry+24,0,0,6.283);ctx.fill();ctx.fillStyle='#a8d4d3';ctx.beginPath();ctx.ellipse(cx,cy,rx,ry,0,0,6.283);ctx.fill();ctx.fillStyle='#2dabc1';ctx.beginPath();ctx.ellipse(cx,cy,rx*b.radius,ry*b.radius,0,0,6.283);ctx.fill();ctx.strokeStyle='#e6fcfb';ctx.lineWidth=3;ctx.stroke();
        b.effects.forEach(e=>{ctx.fillStyle=e.type==='slick'?'#dff8ed99':'#7ae8edaa';ctx.beginPath();ctx.ellipse(cx+e.x*rx,cy+e.y*ry,rx*.09,ry*.09,0,0,6.283);ctx.fill();});
        b.powerups.forEach(p=>{ctx.fillStyle='#fff7bf';ctx.beginPath();ctx.arc(cx+p.x*rx,cy+p.y*ry,13,0,6.283);ctx.fill();ctx.fillStyle='#15384a';ctx.font='bold 12px sans-serif';ctx.textAlign='center';ctx.fillText(({Soap:'S',Vortex:'V',Shield:'◆','Big bump':'B','Bubble blast':'●','Speed boost':'⚡'})[p.type]||'?',cx+p.x*rx,cy+p.y*ry+4);});
        scene.racers.filter(r=>r.alive || r===b.finalFall).forEach(r=>{let x=cx+r.x*rx,y=cy+r.y*ry;drawDuck(ctx,x,y,.58,lookFor(r.name));ctx.fillStyle='#10283b';ctx.font='bold 12px sans-serif';ctx.textAlign='center';ctx.fillText(r.name,x,y-42);if(r.flashUntil>b.time){ctx.fillStyle='#ffe45a';ctx.fillText(r.flash,x,y-57);}if(r.shield){ctx.strokeStyle='#fff';ctx.beginPath();ctx.arc(x,y-15,29,0,6.283);ctx.stroke();}});ctx.textAlign='start';
    }
    function endBrawl(s) { let winner=s.racers.find(r=>r.alive) || s.brawl.out.pop(); winner.finish=+s.brawl.time.toFixed(2); let order=[winner,...s.brawl.out.reverse()]; state.brawl.phase='finished'; finishHeat(order); }
    function finishHeat(ordered) {
        stopCrowd();
        sound(900, .3);
        let h = scene.heat,
            r = scene.round;
        h.order = ordered.map(x => ({
            name: x.name,
            time: x.finish
        }));
        h.winners = ordered.slice(0, h.final ? 1 : h.advancerCount).map(x => x.name);
        h.finished = true;
        if (h.final) {
            state.podium = h.order.slice(0, 3);
            state.champion = h.winners[0];
            buildResults();
            celebrate();
            return
        }
        state.phase = 'heat-result';
        let last = state.currentHeat === r.heats.length - 1;
        if (last) {
            let out = r.heats.flatMap(x => x.order.slice(x.advancerCount));
            r.luckyLosers = shuffleList(out).slice(0, r.luckyLoserCount).map(x => x.name);
            r.heats.forEach(x => x.luckyLosers = r.luckyLosers.filter(n => x.order.some(y => y.name === n)));
            resolve()
        }
        let qualifiers = [...h.winners, ...h.luckyLosers.map(n => `${n} (lucky loser)`)];
        let eliminated = h.order.filter(x => !h.winners.includes(x.name) && !r.luckyLosers.includes(x.name));
        if (last) {
            state.currentRound++;
            state.currentHeat = 0
        } else state.currentHeat++;
        let next = state.rounds[state.currentRound].heats[state.currentHeat];
        $('hud').hidden = true;
        $('standingsBox').hidden = true;
        $('overlay').hidden = false;
        $('overlayContent').innerHTML = `<h2>${esc(h.label.toUpperCase())} IS OVER</h2><p>These ${qualifiers.length} ducks go through</p><div class="qualifiers">${qualifiers.map(x=>`<span>${esc(x)}</span>`).join('')}</div><details><summary>${eliminated.length} ducks are out</summary><p>${eliminated.map(x=>esc(x.name)).join(', ')||'None'}</p></details>${nextStrip(next)}<button class="primary" id="overlayTimer">STARTING IN ${fast?0:5}</button><div class="overlay-actions"><button id="overlayPause" class="secondary">Pause</button><button id="overlaySetup" class="secondary">Setup</button></div>`;
        renderBracket();
        overlayCountdown(fast ? 200 : 5000, () => prepareHeat(true))
    }

    function buildResults() {
        let all = [];
        for (let ri = state.rounds.length - 1; ri >= 0; ri--) {
            let r = state.rounds[ri],
                arr = r.heats.flatMap(h => (h.order || []).filter(x => r.final || (!h.winners.includes(x.name) && !r.luckyLosers.includes(x.name))).map(x => ({
                    ...x,
                    roundOut: r.label
                })));
            if (!r.final || !r.heats[0].brawl) arr.sort((a, b) => a.time - b.time);
            all.push(...arr)
        }
        state.results = all.map((x, i) => ({
            rank: i + 1,
            ...x
        }))
    }

    function celebrate() {
        state.phase = 'champion';
        $('overlay').hidden = true;
        $('hud').hidden = true;
        $('standingsBox').hidden = true;
        $('championPanel').hidden = false;
        $('eventBanner').hidden = true;
        if (!state.muted) [0,150,300].forEach((d,i)=>setTimeout(()=>sound(523+i*130,.22,'triangle'),d));
        $('champTitle').textContent = state.title;
        $('champName').textContent = state.champion;
        let p = state.podium;
        let item = (x, place) => x ? `<div class="podium-entry ${place===1?'first':''}"><div class="duck-icon">${duckCanvas(x.name, 'podium-duck')}</div><strong>${place===1?'1st':place===2?'2nd':'3rd'} · ${esc(x.name)}</strong><small>${scene.heat.brawl ? `${x.time.toFixed(2)}s survived` : place===1?`${x.time.toFixed(2)}s`:`+${(x.time-p[0].time).toFixed(2)}s`}</small></div>` : '<div class="podium-entry"></div>';
        $('podium').innerHTML = item(p[1], 2) + item(p[0], 1) + item(p[2], 3);
        paintDucks($('podium'));
        $('confetti').innerHTML = Array.from({
            length: 70
        }, (_, i) => `<span style="left:${i*37%100}%;background:${['#f5c518','#70dbe3','#f18085'][i%3]};animation-delay:${-i%7*.4}s"></span>`).join('');
        renderBracket()
    }

    function results() {
        state.phase = 'results';
        $('championPanel').hidden = true;
        $('resultsPanel').hidden = false;
        let prev = '';
        $('resultsList').innerHTML = state.results.map(x => {
            let head = x.roundOut !== prev ? `<h3 class="result-section">${x.roundOut==='Final'?'FINALISTS':`OUT IN ${esc(x.roundOut.toUpperCase())}`}</h3>` : '';
            prev = x.roundOut;
            let medal = x.rank === 1 ? '🥇' : x.rank === 2 ? '🥈' : x.rank === 3 ? '🥉' : '';
            return `${head}<div class="result-row"><b>${medal||x.rank}</b><span><i style="display:inline-block;background:${lookFor(x.name).body}"></i> ${esc(x.name)}</span><small>${x.time.toFixed(2)} s</small></div>`
        }).join('')
    }

    function resizeCanvas() {
        let rect = canvas.getBoundingClientRect(),
            dpr = Math.min(devicePixelRatio || 1, 2);
        canvas.width = rect.width * dpr;
        canvas.height = rect.height * dpr;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        if (scene) { if (state.phase === 'brawl') drawBrawl(); else drawScene(scene, performance.now()); }
    }

    function drawScene(s, t) {
        const w = canvas.clientWidth,
            h = canvas.clientHeight;
        if (!w || !h) return;
        ctx.clearRect(0, 0, w, h);
        const sky = ctx.createLinearGradient(0, 0, 0, h * .4);
        sky.addColorStop(0, '#83c8df');
        sky.addColorStop(1, '#d6e9d4');
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#759b82';
        ctx.beginPath();
        ctx.moveTo(0, h * .29);
        for (let x = 0; x <= w + 40; x += 40) ctx.lineTo(x, h * (.27 + .018 * Math.sin(x * .008)));
        ctx.lineTo(w, h * .39);
        ctx.lineTo(0, h * .39);
        ctx.fill();
        ctx.fillStyle = '#779c6c';
        ctx.fillRect(0, h * .32, w, h * .08);
        // Far bank and its scenery move more slowly than the water.
        const offset = (s.camera * 1.1) % 135;
        for (let x = -150 - offset; x < w + 150; x += 135) {
            ctx.fillStyle = '#5c4934';
            ctx.fillRect(x + 56, h * .245, 7, h * .12);
            ctx.fillStyle = '#315f4d';
            ctx.beginPath();
            ctx.arc(x + 59, h * .24, 27, 0, Math.PI * 2);
            ctx.arc(x + 42, h * .26, 19, 0, Math.PI * 2);
            ctx.arc(x + 75, h * .26, 20, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.strokeStyle = '#c5ad7a';
        ctx.lineWidth = 3;
        for (let x = -100 - (s.camera * 1.5) % 62; x < w + 70; x += 62) {
            ctx.beginPath();
            ctx.moveTo(x, h * .34);
            ctx.lineTo(x, h * .4);
            ctx.stroke();
        }
        ctx.beginPath();
        ctx.moveTo(0, h * .355);
        ctx.lineTo(w, h * .355);
        ctx.moveTo(0, h * .38);
        ctx.lineTo(w, h * .38);
        ctx.stroke();
        const water = ctx.createLinearGradient(0, h * .39, 0, h);
        water.addColorStop(0, '#24b7d1');
        water.addColorStop(1, '#087ca9');
        ctx.fillStyle = water;
        ctx.fillRect(0, h * .4, w, h * .6);
        ctx.strokeStyle = '#b0f3f455';
        ctx.lineWidth = 2;
        for (let row = 0; row < 8; row++) {
            let y = h * (.44 + row * .075);
            for (let x = -100 - ((s.camera * (2 + row * .12) + t * .018) % 120); x < w; x += 120) {
                ctx.beginPath();
                ctx.moveTo(x, y + Math.sin(t * .002 + x) * 3);
                ctx.quadraticCurveTo(x + 20, y - 4, x + 42, y);
                ctx.stroke();
            }
        }
        const scale = Math.max(1.1, w / 520),
            worldX = m => w * .31 + (m - s.camera) * scale;
        (s.hazards || []).forEach(ob => {
            let x=worldX(ob.m), y=h*(.48+ob.lane*.43); if(x < -60 || x > w+60) return;
            ctx.save(); ctx.translate(x,y); ctx.strokeStyle='#e4ffff'; ctx.lineWidth=3;
            if(ob.type==='whirlpool') { ctx.strokeStyle='#d5ffff'; for(let i=0;i<3;i++){ctx.beginPath();ctx.ellipse(0,0,10+i*8,4+i*3,t*.001,0,Math.PI*1.6);ctx.stroke();} }
            else if(ob.type==='log') {ctx.fillStyle='#80502e'; ctx.beginPath();ctx.ellipse(0,0,30,9,.1,0,Math.PI*2);ctx.fill();ctx.stroke();}
            else {ctx.fillStyle='#f39682';ctx.beginPath();ctx.ellipse(Math.sin(t*.003)*12,0,17,9,0,0,Math.PI*2);ctx.fill();ctx.fillStyle='#193445';ctx.fillRect(8,-4,3,3);}
            ctx.restore();
        });
        // Start dock and finish line are fixed in world space.
        let start = worldX(0);
        if (start > -100 && start < w + 100) {
            ctx.fillStyle = '#936437';
            ctx.beginPath();
            ctx.moveTo(start - 35, h * .39);
            ctx.lineTo(start + 5, h * .39);
            ctx.lineTo(start - 45, h);
            ctx.lineTo(start - 105, h);
            ctx.closePath();
            ctx.fill();
            ctx.strokeStyle = '#d3a562';
            ctx.lineWidth = 3;
            for (let y = h * .42; y < h; y += 22) {
                ctx.beginPath();
                ctx.moveTo(start - 35 - (y - h * .39) * .1, y);
                ctx.lineTo(start + 2 - (y - h * .39) * .13, y);
                ctx.stroke();
            }
            ctx.save();
            ctx.translate(start - 27, h * .53);
            ctx.rotate(-1.46);
            ctx.fillStyle = '#ffe355';
            ctx.font = 'bold 15px Nunito, system-ui, sans-serif';
            ctx.fillText('START', 0, 0);
            ctx.restore();
        }
        let finish = worldX(600);
        if (finish > -100 && finish < w + 100) {
            ctx.save();
            ctx.transform(1, 0, -.12, 1, 0, 0);
            for (let y = h * .4, j = 0; y < h; y += 18, j++)
                for (let k = 0; k < 2; k++) {
                    ctx.fillStyle = (j + k) % 2 ? '#bc3037' : '#fff';
                    ctx.fillRect(finish + k * 18 + y * .12, y, 18, 18);
                }
            ctx.restore();
            ctx.fillStyle = '#172e35';
            ctx.fillRect(finish - 8, h * .28, 6, h * .14);
            ctx.fillRect(finish + 83, h * .28, 6, h * .14);
            ctx.fillStyle = '#bc3037';
            ctx.fillRect(finish - 10, h * .27, 100, 25);
            ctx.fillStyle = '#fff';
            ctx.font = 'bold 13px Nunito, system-ui, sans-serif';
            ctx.fillText('FINISH', finish + 15, h * .27 + 17);
        }
        for (let m = 100; m < 600; m += 100) {
            let x = worldX(m);
            if (x > 0 && x < w) {
                ctx.fillStyle = '#ffffff99';
                ctx.font = 'bold 12px Nunito, system-ui, sans-serif';
                ctx.fillText(`${600-m} m`, x, h * .47);
                ctx.fillStyle = '#eee5cf';
                ctx.fillRect(x - 20, h * .91, 48, 22);
                ctx.fillStyle = '#243552';
                ctx.fillText(`${600-m} m`, x - 16, h * .91 + 15);
            }
        }
        let order = [...s.racers].sort((a, b) => b.progress - a.progress);
        const DRAW_CAP = 28;
        let candidates = s.racers.map((r, i) => {
            const x = worldX(r.progress);
            return {r, i, x, inView: x > -80 && x < w + 80, isYou: r.name === viewerName, isLead: r === order[0], isFollow: followName && r.name === followName};
        });
        let drawList = candidates.filter(c => c.inView || c.isYou || c.isLead || c.isFollow);
        if (drawList.length > DRAW_CAP) {
            const must = drawList.filter(c => c.isYou || c.isLead || c.isFollow);
            const rest = drawList.filter(c => !c.isYou && !c.isLead && !c.isFollow)
                .sort((a, b) => Math.abs(a.x - w * .5) - Math.abs(b.x - w * .5));
            drawList = must.concat(rest.slice(0, Math.max(0, DRAW_CAP - must.length)));
        }
        perf.ducksDrawn = drawList.length;
        const spread = order.length ? order[0].progress - order[order.length - 1].progress : 999;
        const pack = s.racers.length > 8 && spread < 40;
        drawList.forEach(({r, i, x}) => {
            let depth = (i + 1) / (s.racers.length + 1),
                y = h * (.48 + depth * .43) + Math.sin(t * .004 + r.phase) * 4,
                size = (.65 + depth * .55) * Math.min(1.15, w / 600 + .35);
            const look = lookFor(r.name);
            ctx.strokeStyle = '#e5ffff99';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.ellipse(x - 24 * size, y + 15 * size, 37 * size, 7 * size, 0, 0, Math.PI * 2);
            ctx.stroke();
            blitDuck(ctx, x, y, size, look);
            let name = r.name.length > 18 ? r.name.slice(0, 17) + '…' : r.name;
            let rank = order.indexOf(r) + 1,
                leader = rank === 1,
                isYou = r.name === viewerName;
            if (pack && !isYou && rank > 3) return;
            const lift = (i % 4) * 14;
            y -= lift;
            ctx.font = 'bold 12px Nunito, system-ui, sans-serif';
            let tw = ctx.measureText(name).width,
                bw = tw + 40;
            ctx.fillStyle = isYou ? '#3d6bff' : leader ? '#f5c518' : '#071923e8';
            roundRect(x - bw / 2, y - 62 * size, bw, 23, 5);
            ctx.fill();
            ctx.fillStyle = look.body;
            ctx.fillRect(x - bw / 2, y - 62 * size, 6, 23);
            ctx.fillStyle = (leader && !isYou) ? '#1b1404' : '#fff';
            ctx.fillText(String(rank), x - bw / 2 + 12, y - 46 * size);
            ctx.fillStyle = (leader && !isYou) ? '#1b1404' : '#fff';
            ctx.fillText(name, x - bw / 2 + 28, y - 46 * size);
        });
        if (s.racers.length > drawList.length) {
            ctx.fillStyle = '#071923cc';
            ctx.fillRect(w - 168, h * .42, 156, 26);
            ctx.fillStyle = '#fff';
            ctx.font = 'bold 11px Nunito, system-ui, sans-serif';
            ctx.fillText(`Showing ${drawList.length} of ${s.racers.length}`, w - 160, h * .42 + 17);
        }
    }

    function roundRect(x, y, w, h, r) {
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, r);
    }

    function getSprite(look) {
        const key = look.colorId + '|' + look.accessoryId;
        let c = spriteCache.get(key);
        if (!c) {
            c = document.createElement('canvas');
            c.width = 192;
            c.height = 192;
            drawDuck(c.getContext('2d'), 96, 118, 1.7, look);
            spriteCache.set(key, c);
            perf.cache = spriteCache.size;
        }
        return c;
    }
    function blitDuck(ctx, x, y, size, look) {
        const spr = getSprite(look);
        const w = 70 * size, h = 70 * size;
        ctx.drawImage(spr, x - w / 2, y - h * 0.72, w, h);
    }
    function drawDuck(ctx, x, y, s, c) {

        ctx.save();
        ctx.translate(x, y);
        ctx.scale(s, s);
        ctx.fillStyle = '#075c7a55';
        ctx.beginPath();
        ctx.ellipse(0, 17, 35, 8, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = c.body;
        ctx.beginPath();
        ctx.moveTo(-37, -3);
        ctx.quadraticCurveTo(-31, 20, 0, 20);
        ctx.quadraticCurveTo(31, 19, 30, -1);
        ctx.quadraticCurveTo(22, -8, 7, -9);
        ctx.quadraticCurveTo(-8, -11, -19, -5);
        ctx.quadraticCurveTo(-32, -2, -37, -9);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.arc(12, -17, 17, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = c.shade;
        ctx.beginPath();
        ctx.ellipse(-11, 4, 16, 8, -.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = c.bill;
        ctx.beginPath();
        ctx.moveTo(26, -17);
        ctx.quadraticCurveTo(42, -15, 36, -9);
        ctx.lineTo(26, -9);
        ctx.fill();
        ctx.fillStyle = '#1b2525';
        ctx.beginPath();
        ctx.arc(18, -21, 2.2, 0, Math.PI * 2);
        ctx.fill();
        // Original, deliberately bold shapes stay legible on small ducks.
        const id = c.accessoryId;
        const poly = (points, fill) => { ctx.fillStyle = fill; ctx.beginPath(); points.forEach(([x,y],i) => i ? ctx.lineTo(x,y) : ctx.moveTo(x,y)); ctx.closePath(); ctx.fill(); };
        const line = (color, width, fn) => { ctx.strokeStyle=color; ctx.lineWidth=width; ctx.lineCap='round'; ctx.beginPath(); fn(); ctx.stroke(); };
        if (id === 'top-hat') { ctx.fillStyle='#172032'; ctx.fillRect(-2,-58,28,24); ctx.fillRect(-10,-36,44,6); ctx.fillStyle='#f5c518'; ctx.fillRect(-2,-40,28,4); }
        if (id === 'crown') { poly([[-6,-34],[-4,-54],[6,-42],[12,-56],[18,-42],[28,-54],[30,-34]],'#f5c518'); ctx.fillStyle='#d85268'; ctx.beginPath(); ctx.arc(12,-42,3,0,7); ctx.fill(); ctx.fillStyle='#6ec5e8'; ctx.beginPath(); ctx.arc(4,-40,2.2,0,7); ctx.arc(20,-40,2.2,0,7); ctx.fill(); }
        if (id === 'sunglasses') { line('#e8bb4a',2.4,()=>{ctx.moveTo(0,-23);ctx.lineTo(31,-23)}); ctx.fillStyle='#172032'; ctx.fillRect(2,-27,12,9); ctx.fillRect(16,-27,12,9); }
        if (id === 'cowboy-hat') { poly([[-2,-36],[2,-52],[12,-56],[22,-50],[28,-54],[32,-36]],'#8c542c'); line('#61391e',5,()=>{ctx.moveTo(-10,-35);ctx.quadraticCurveTo(14,-26,36,-35)}); }
        if (id === 'party-hat' || id === 'wizard-hat') { poly([[-4,-34],[12,-62],[28,-34]],id==='party-hat'?'#ef6e80':'#70529f'); line('#f5c518',3.2,()=>{ctx.moveTo(2,-42);ctx.lineTo(22,-42)}); if(id==='party-hat'){ctx.fillStyle='#f5c518';ctx.beginPath();ctx.arc(12,-62,4,0,7);ctx.fill();} else { ctx.fillStyle='#f5c518'; ctx.beginPath(); ctx.arc(8,-48,1.6,0,7); ctx.arc(16,-52,1.6,0,7); ctx.fill(); } }
        if (id === 'bow') { poly([[-2,-22],[-14,-32],[-14,-14],[2,-20],[16,-32],[16,-14]],'#e65c80'); ctx.fillStyle='#f6c45a';ctx.fillRect(-2,-24,8,8); }
        if (id === 'headphones') { line('#38485f',5,()=>ctx.arc(12,-18,20,Math.PI,Math.PI*2)); ctx.fillStyle='#1d2b41';ctx.beginPath();ctx.roundRect(-12,-26,9,16,3);ctx.roundRect(27,-26,9,16,3);ctx.fill(); }
        if (id === 'pirate-hat') { poly([[-10,-34],[-6,-52],[6,-46],[12,-56],[18,-46],[30,-52],[34,-34]],'#182033'); line('#e4b94c',2.4,()=>{ctx.moveTo(2,-38);ctx.lineTo(22,-38)}); }
        if (id === 'santa-hat') { poly([[-4,-34],[6,-58],[28,-50],[34,-40],[16,-46],[26,-34]],'#d94c55'); ctx.fillStyle='#fff5df';ctx.fillRect(-6,-38,32,6);ctx.beginPath();ctx.arc(34,-40,5,0,7);ctx.fill(); }
        if (id === 'chain') { line('#f5c518',3.4,()=>{ctx.moveTo(0,-2);ctx.quadraticCurveTo(12,16,26,-2)});ctx.fillStyle='#f5c518';ctx.beginPath();ctx.arc(13,8,4,0,7);ctx.fill(); }
        if (id === 'halo') { ctx.strokeStyle='#f5d66d';ctx.lineWidth=4;ctx.beginPath();ctx.ellipse(12,-48,18,6,0,0,7);ctx.stroke(); }
        ctx.restore();
    }
    $('names').value = Array.from({
        length: 16
    }, (_, i) => `Duck ${i+1}`).join('\n');
    $('lobbyGrid').onclick = e => { const card=e.target.closest('[data-lobby-name]'); if(card) selectLobbyDuck(card.dataset.lobbyName); };
    $('lobbyCustomize').onclick = e => { const color=e.target.closest('[data-color]'); if(color) { lobby.chosen.add(lobby.selected); setLook(lobby.selected,{colorId:color.dataset.color}); } if(e.target.closest('#lobbyReady')) setReady(lobby.selected,!lobby.ready[lobby.selected]); };
    $('lobbyCustomize').onchange = e => { if(e.target.id==='lobbyAccessory') { lobby.chosen.add(lobby.selected); setLook(lobby.selected,{accessoryId:e.target.value}); } };
    $('lobbyBack').onclick=setup; $('lobbyStart').onclick=startFromLobby; $('randomUnready').onclick=randomizeUnready;
    $('names').oninput = sync;
    $('title').oninput = () => state.title = $('title').value.trim() || 'Knockout Duck Race';
    $('add').onclick = () => {
        let i = 1;
        while (state.names.includes(`Duck ${i}`)) i++;
        $('names').value = [...state.names, `Duck ${i}`].join('\n');
        sync()
    };
    $('remove').onclick = () => {
        $('names').value = state.names.slice(0, -1).join('\n');
        sync()
    };
    $('clear').onclick = () => {
        $('names').value = '';
        sync()
    };
    $('quickFill').innerHTML = [8, 16, 32, 50, 100].map(n => `<button data-fill="${n}">${n}</button>`).join('');
    $('quickFill').onclick = e => {
        let n = +e.target.dataset.fill;
        if (n) {
            $('names').value = Array.from({
                length: n
            }, (_, i) => `Duck ${i+1}`).join('\n');
            sync()
        }
    };

    function setGroups(n) {
        state.groups = n < 2 ? 0 : Math.min(Math.floor(state.names.length / 2), Math.floor(n));
        if (state.mode === 'custom' && !validCustom()) {
            state.mode = 'automatic';
            customValues = [];
            toast('That custom plan no longer fits. Switched to Automatic.')
        }
        plan()
    }

    function setLucky(n) {
        state.luckyLosers = Math.max(0, Math.min(state.names.length - 1, Math.floor(n) || 0));
        if (state.mode === 'custom' && !validCustom()) {
            state.mode = 'automatic';
            customValues = [];
            toast('That custom plan no longer fits. Switched to Automatic.')
        }
        plan()
    }
    $('groupsPlus').onclick = () => setGroups(state.groups ? state.groups + 1 : 2);
    $('groupsMinus').onclick = () => setGroups(state.groups === 2 ? 0 : state.groups - 1);
    $('luckyPlus').onclick = () => setLucky(state.luckyLosers + 1);
    $('luckyMinus').onclick = () => setLucky(state.luckyLosers - 1);
    $('automatic').onclick = () => {
        state.mode = 'automatic';
        customValues = [];
        plan()
    };
    $('custom').onclick = () => {
        state.mode = 'custom';
        customValues = state.rounds.filter(r => !r.final).map(r => r.advancerCount);
        plan()
    };
    $('roundsPlan').onclick = e => {
        if (e.target.dataset.change) {
            if (state.mode !== 'custom') {
                state.mode = 'custom';
                customValues = state.rounds.filter(r => !r.final).map(r => r.advancerCount)
            }
            let [i, d] = e.target.dataset.change.split(',').map(Number);
            customValues[i] += d;
            if (!validCustom()) {
                state.mode = 'automatic';
                customValues = [];
                toast('That custom plan no longer fits. Switched to Automatic.')
            }
            plan()
        }
        if (e.target.dataset.remove !== undefined) {
            customValues.splice(+e.target.dataset.remove, 1);
            plan()
        }
    };
    $('addRound').onclick = () => {
        let n = state.rounds.at(-1)?.advancerCount || 0;
        if (n > 2) {
            customValues.push(Math.max(1, Math.floor(n / 2)));
            plan()
        } else toast('There are too few ducks to add another round.')
    };

    function shuffle() {
        seed = (Math.random() * 4294967296) >>> 0;
        randState = seed;
        state.seeded = shuffleList(state.seeded);
        plan()
    }
    $('shuffleSetup').onclick = shuffle;
    $('start').onclick = start;
    $('backSetup').onclick = setup;
    $('stop').onclick = setup;
    $('pauseRace').onclick = () => {
        paused = !paused;
        if (paused) stopCrowd();
        else startCrowd();
        $('pauseRace').innerHTML = paused ? '▶ <small>Resume</small>' : 'Ⅱ <small>Pause</small>'
    };
    $('sound').onclick = () => {
        state.muted = !state.muted;
        if (state.muted) stopCrowd();
        else if (state.phase === 'racing' && !paused) startCrowd();
        $('sound').innerHTML = state.muted ? '♩ <small>Muted</small>' : '♫ <small>Sound</small>';
        if (!state.muted) sound()
    };
    $('raceAgain').onclick = () => {
        shuffle();
        start()
    };
    $('replay').onclick = () => {
        if (scene && scene.heat.final && scene.heat.brawl) { runId++; state.champion=null; state.podium=[]; state.results=[]; scene.heat.finished=false; $('championPanel').hidden=true; brawlIntro(scene.heat, scene.round); } else start();
    };
    $('showResults').onclick = results;
    $('closeResults').onclick = () => {
        state.phase = 'champion';
        $('resultsPanel').hidden = true;
        $('championPanel').hidden = false
    };
    $('downloadCsv').onclick = () => {
        let csv = 'Rank,Name,Time,Round out\n' + state.results.map(x => `${x.rank},"${x.name.replace(/"/g,'""')}",${x.time.toFixed(2)},"${x.roundOut}"`).join('\n');
        let a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([csv], {
            type: 'text/csv'
        }));
        a.download = 'duck-race-results.csv';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    };
    $('downloadPng').onclick = () => {
        let c = document.createElement('canvas');
        c.width = 900;
        c.height = 140 + state.results.length * 32;
        let x = c.getContext('2d');
        x.fillStyle = '#11183b';
        x.fillRect(0, 0, c.width, c.height);
        x.fillStyle = '#f5c518';
        x.font = 'bold 32px sans-serif';
        x.fillText(state.title + ' — FULL RESULT', 35, 55);
        x.font = '18px sans-serif';
        state.results.forEach((r, i) => {
            x.fillStyle = lookFor(r.name).body;
            x.fillRect(40, 95 + i * 32, 12, 12);
            x.fillStyle = '#fff';
            x.fillText(`${r.rank}. ${r.name}`, 62, 110 + i * 32);
            x.fillText(`${r.time.toFixed(2)} s · ${r.roundOut}`, 580, 110 + i * 32)
        });
        let a = document.createElement('a');
        a.href = c.toDataURL('image/png');
        a.download = 'duck-race-results.png';
        a.click()
    };
    window.addEventListener('keydown', e => {
        if (!/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) && e.ctrlKey && e.key === 'Enter' && state.phase === 'countdown' && !$('raceNow')?.hidden && $('raceNow')) countdown()
    });
    window.addEventListener('resize', () => {
        resizeCanvas();
        renderBracket()
    });
    window.__duckRace = {
        setNames(names) {
            $('names').value = names.join('\n');
            sync()
        },
        setFinalMode, setHazards(v) { state.hazards=!!v; saveOptions(); }, setEvents(v) { state.events=!!v; saveOptions(); }, setChaos, cheer, setSeats, setAllCpu, startBrawl,
        setGroups,
        setLuckyLosers: setLucky,
        setMode(mode) {
            state.mode = mode === 'custom' ? 'custom' : 'automatic';
            customValues = state.mode === 'custom' ? state.rounds.filter(r => !r.final).map(r => r.advancerCount) : [];
            plan()
        },
        setAdvance(n) {
            state.mode = 'custom';
            customValues = state.rounds.filter(r => !r.final).map(r => r.advancerCount);
            if (customValues.length) customValues[0] = Math.floor(n);
            if (!validCustom()) {
                state.mode = 'automatic';
                customValues = [];
                toast('That custom plan no longer fits. Switched to Automatic.')
            }
            plan()
        },
        setGoThrough(n) {
            this.setAdvance(n)
        },
        shuffle,
        setSeed(n) {
            const v = Number(n);
            if (!Number.isFinite(v)) return false;
            seed = v >>> 0;
            randState = seed;
            return seed;
        },
        loadHubRace(data) {
            if (!data || !Array.isArray(data.names) || !data.names.length) return false;
            hubMode = true;
            if (data.title) { state.title = String(data.title); if ($('title')) $('title').value = state.title; }
            viewerName = data.viewer || null;
            followName = data.follow === false ? 'leader' : (data.follow || data.viewer || 'leader');
            state.seeded = [];
            this.setNames(data.names);
            if (data.finalMode === 'race' || data.finalMode === 'brawl') setFinalMode(data.finalMode);
            if (data.hazards !== undefined) { state.hazards = !!data.hazards; }
            if (data.events !== undefined) { state.events = !!data.events; }
            if (data.chaos) setChaos(data.chaos);
            if (data.cheerEnabled !== undefined) cheerEnabled = !!data.cheerEnabled;
            if (data.groups != null) setGroups(data.groups);
            if (data.luckyLosers != null) setLucky(data.luckyLosers);
            const looks = data.looks || {};
            data.names.forEach(name => {
                const look = looks[name];
                if (look) setLook(name, {colorId: look.colorId, accessoryId: look.accessoryId});
            });
            if (data.seed != null) this.setSeed(data.seed);
            hubCatchUp = (!data.replay && data.startedAt && !data.paused) ? Math.max(0, ((Number(data.serverNow) || Date.now()) - Number(data.startedAt)) / 1000) : 0;
            ensureRaceChrome();
            return startFromLobby({keepLooks:true});
        },
        setViewer(name) { viewerName = name || null; },
        setFollow(name) { followName = name || 'leader'; return followName; },
        findDuck(name) { findQuery = name || ''; findName = name || ''; renderBracket(); return findDuckHeats(findQuery); },
        setCheerEnabled(v) { cheerEnabled = !!v; },
        setPaused(v) {
            paused = !!v;
            if (paused) stopCrowd();
            else if (state.phase === 'racing') startCrowd();
            if ($('pauseRace')) $('pauseRace').innerHTML = paused ? '▶ <small>Resume</small>' : 'Ⅱ <small>Pause</small>';
            return paused;
        },
        stopRace() { setup(); return true; },
        start, selectLobbyDuck, setReady, startFromLobby,
        setMuted(v) {
            state.muted = !!v;
            if (state.muted) stopCrowd();
            else if (state.phase === 'racing' && !paused) startCrowd()
        },
        getLooks() { return JSON.parse(JSON.stringify(looks)); },
        setLook,
        setColor(name, colorId) { setLook(name, {colorId}); },
        setAccessory(name, accessoryId) { setLook(name, {accessoryId}); },
        randomizeColors() { randomizeColors(false); },
        randomizeAccessories,
        resetLooks() { randomizeColors(true); },
        getState() {
            const heatCounts = (state.rounds || []).map(r => ({label: r.label, heats: r.heats.length, ducks: r.heats.reduce((a,h)=>a+h.racers.length,0), advancers: r.heats.reduce((a,h)=>a+h.advancerCount,0)}));
            return JSON.parse(JSON.stringify({...state, viewer: viewerName, follow: followName, findName, cheerEnabled, hubMode, paused, seed, perf: {...perf, cache: spriteCache.size}, heatCounts, lobby: {selected:lobby.selected, ready:Object.fromEntries(state.names.map(n=>[n,!!lobby.ready[n]])), readyCount:state.names.filter(n=>lobby.ready[n]).length, total:state.names.length}, looks: Object.fromEntries(state.names.map(n => [n, looks[n]]))}))
        }
    };
    sync();
})();