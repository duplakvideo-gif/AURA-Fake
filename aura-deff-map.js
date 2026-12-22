(async function () {
  'use strict';
  const gd = window.game_data;
  if (!gd || gd.screen !== 'map') return alert('AURA: otvor hernú mapu a spusti skript.');
  if (window.AURA_DEFF_MAP) { window.AURA_DEFF_MAP.close(); return; }
  const weights = {spear:1,sword:1,archer:1,heavy:4};
  const units = (Array.isArray(gd.units) ? gd.units : Object.keys(weights)).filter(u => u in weights);
  const base = new URL(location.href);
  const sleep = ms => new Promise(resolve => setTimeout(resolve,ms));
  const rows = new Map();
  let stopped = false, running = false, timer;
  const panel = document.createElement('div');
  panel.style.cssText = 'position:fixed;top:88px;right:15px;z-index:2147483001;background:#151b20;color:#fff;border:1px solid #536571;border-radius:8px;padding:12px;width:255px;font:12px Arial,sans-serif;box-shadow:0 4px 24px #0007';
  panel.innerHTML = '<div style="font-size:15px;font-weight:bold;color:#8effbe">AURA DEFF MAP V4 <button type="button" data-close style="float:right">×</button></div><div data-group style="margin:9px 0"></div><div data-total></div><div data-status style="margin:10px 0;color:#d4dbe2"></div><div data-map-status style="color:#aab8c5;margin-bottom:8px"></div><div data-cache-status style="color:#fbbf24;margin-bottom:8px;font-size:11px"></div><button type="button" data-refresh title="Načítať nové údaje zo servera">Obnoviť</button> <button type="button" data-change>Skupina</button> <button type="button" data-diagnostic>Diagnostika</button><details style="margin-top:8px"><summary>Prehľad dedín</summary><div data-list style="max-height:180px;overflow:auto"></div></details><div style="margin-top:8px;color:#aab8c5">Zelená: v dedine · Modrá: prichádza<br>TJ × 4 · ? = neoverené</div>';
  document.body.append(panel);
  const layer = document.createElement('div');
  layer.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483000;overflow:hidden';
  document.body.append(layer);
  const q = key => panel.querySelector('[data-'+key+']');
  const fmt = n => new Intl.NumberFormat('sk-SK').format(n);
  const short = n => n === null ? '?' : n >= 1000 ? (Math.round(n/100)/10).toString().replace('.',',')+'k' : String(n);
  const number = value => {
    const s = String(value ?? '').trim().replace(/[\s.\u00a0\u202f]/g,'');
    if (!/^\d+$/.test(s)) return null;
    return Number(s);
  };
  const clean = s => String(s || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
  const url = (screen,params={}) => {
    const u = new URL('/game.php',location.origin);
    for (const k of ['t','village']) if (base.searchParams.has(k)) u.searchParams.set(k,base.searchParams.get(k));
    if (!u.searchParams.has('village')) u.searchParams.set('village',gd.village.id);
    u.searchParams.set('screen',screen);
    for (const [k,v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') u.searchParams.set(k,v);
    return u;
  };
  let nextRequestAt = 0, blocked = false;
  const controller = new AbortController();
  const commandCache = new Map();
  const requestInterval = 350;
  const workers = 3;
  async function get(u,json=false) {
    const due = Math.max(Date.now(),nextRequestAt);
    nextRequestAt = due + requestInterval;
    await sleep(Math.max(0,due-Date.now()));
    if (stopped || blocked) throw Error('Načítavanie zastavené');
    const res = await fetch(u,{credentials:'same-origin',cache:'no-store',signal:controller.signal});
    if(res.status===429 || res.status===403) blocked=true;
    if(!res.ok) throw Error('HTTP '+res.status);
    if(json) return res.json();
    return new DOMParser().parseFromString(await res.text(),'text/html');
  }
  function coordsOf(el) {
    return (el?.textContent?.match(/\b\d{3}\|\d{3}\b/)||[])[0] || '';
  }
  function mapVillage(coord) {
    if(!/^\d{3}\|\d{3}$/.test(coord||'')) return null;
    const [x,y]=coord.split('|');
    const all=window.TWMap?.villages;
    return all?.[x+y] || all?.[coord] || null;
  }
  function idOfMapVillage(v) {
    const id=Array.isArray(v)?v[0]:v?.id;
    return /^\d+$/.test(String(id??''))?String(id):null;
  }
  function villageId(row) {
    // The village-name quickedit ID identifies the row, not the current village in a link URL.
    const quick=row.querySelector('.quickedit-vn[data-id], .village_anchor[data-id]');
    if(quick && /^\d+$/.test(quick.dataset.id||'')) return quick.dataset.id;
    const coord=coordsOf(row);
    const mid=idOfMapVillage(mapVillage(coord));
    if(mid) return mid;
    for(const a of row.querySelectorAll('a[href]')) {
      const href = new URL(a.getAttribute('href'),location.href);
      if(!coordsOf(a)) continue;
      const id = href.searchParams.get('screen')==='info_village'?href.searchParams.get('id'):null;
      if(/^\d+$/.test(id||'')) return id;
      const nested=a.querySelector('[data-id]') || a.closest('[data-id]');
      if(nested && /^\d+$/.test(nested.dataset.id||'')) return nested.dataset.id;
      if(href.searchParams.get('screen')==='overview') {
        const vid=href.searchParams.get('village');
        if(/^\d+$/.test(vid||'')) return vid;
      }
    }
    return null;
  }
  function unitName(cell) {
    const html = cell.outerHTML;
    return (html.match(/(?:unit-item-|unit_)(spear|sword|axe|archer|spy|light|marcher|heavy|ram|catapult|knight|snob|militia)\b/) || [])[1];
  }
  function parseTable(doc) {
    const table = doc.querySelector('#units_table');
    if(!table) throw Error('Nenašiel som tabuľku Prehľady → Jednotky.');
    const header = [...table.querySelectorAll('th')].map(unitName).filter(Boolean);
    const order = header.length ? header : (Array.isArray(gd.units) ? gd.units : null);
    if(!order || !units.every(u=>order.includes(u))) throw Error('Neznáme stĺpce jednotiek.');
    let id = null, name = '';
    for(const tr of table.querySelectorAll('tr')) {
      if(tr.closest('table') !== table) continue;
      const found = villageId(tr);
      if(found) {
        id=found; name=coordsOf(tr.querySelector('.quickedit-vn'))||coordsOf(tr);
        if(!rows.has(id)) rows.set(id,{id,name,home:null,incoming:null,knownIncoming:0,errors:[]});
      }
      if(!id) continue;
      const tds = [...tr.cells];
      if(!tds.some(c=>['v dedine','in village','ve vesnici'].includes(clean(c.textContent)))) continue;
      let cells = tds.filter(c=>c.classList.contains('unit-item') || /\bunit-item-/.test(c.className));
      if(!cells.length) {
        const at=tds.findIndex(c=>['v dedine','in village','ve vesnici'].includes(clean(c.textContent)));
        const candidates=tds.slice(at+1,at+1+order.length);
        if(candidates.length===order.length && candidates.every(c=>number(c.textContent)!==null)) cells=candidates;
      }
      if(!cells.length) continue;
      const r = rows.get(id);
      let total=0, valid=true;
      for(const u of units) {
        const c = cells.find(c=>unitName(c)===u) || (cells.length===order.length ? cells[order.indexOf(u)] : null);
        const n = c ? number(c.textContent) : null;
        if(n===null) {valid=false;break;}
        total+=n*weights[u];
      }
      if(valid) r.home=total;
    }
  }
  function selectedGroup(doc) {
    const active = doc.querySelector('a.group-menu-item.selected, a.group-menu-item.active, #group_menu a.selected, #group_menu .selected a, #group_id option:checked, select[name=group] option:checked, [data-group-id].selected');
    if(active) {
      const href = active.getAttribute('href');
      const id = href ? new URL(href,location.href).searchParams.get('group') : active.value ?? active.dataset.groupId;
      return {id,label:active.textContent.trim()};
    }
    return null;
  }
  const groupFromUrl = base.searchParams.get('group');
  let chosen = groupFromUrl, groupLabel = '';
  const CACHE_TTL=5*60*1000, CACHE_MAX=24*60*60*1000;
  let cacheAt=null, cacheSavedAt=null, cacheProblem='';
  const playerId=String(gd.player?.id??'');
  const storagePrefix=/^\d+$/.test(playerId)&&Number(playerId)>0?'AURA_DEFF_MAP_V4:'+playerId+':'+(base.searchParams.get('t')||'self')+':':null;
  const cacheKey=()=>storagePrefix?storagePrefix+(chosen===null?'server':String(chosen)):null;
  function cacheInfo() {
    const node=q('cache-status');
    if(cacheAt) {
      const mins=Math.floor(Math.max(0,Date.now()-cacheAt)/60000);
      node.textContent='CACHE: '+new Date(cacheAt).toLocaleTimeString('sk-SK')+' · '+(mins===0?'menej než 1 min':mins+' min')+(Date.now()-cacheAt>CACHE_TTL?' · zastarané':'')+' · posledný uložený stav';
    } else if(cacheSavedAt) node.textContent='Uložené do cache: '+new Date(cacheSavedAt).toLocaleTimeString('sk-SK');
    else node.textContent=cacheProblem;
  }
  function readSnapshot() {
    const key=cacheKey();
    if(!key) {cacheProblem='Cache: účet sa nepodarilo identifikovať';return null;}
    try {
      const snap=JSON.parse(localStorage.getItem(key)||'null');
      if(!snap||snap.version!==4||!Number.isFinite(snap.at)||Date.now()-snap.at>CACHE_MAX||snap.at>Date.now()+60000||!Array.isArray(snap.rows)||!snap.rows.length||snap.rows.length>10000) return null;
      const isPop=x=>Number.isSafeInteger(x)&&x>=0;
      const valid=snap.rows.every(r=>r&&/^\d+$/.test(r.id)&&(/^\d{3}\|\d{3}$/.test(r.name)||r.name==='')&&(r.home===null||isPop(r.home))&&(r.incoming===null||isPop(r.incoming))&&isPop(r.knownIncoming));
      if(!valid||new Set(snap.rows.map(r=>r.id)).size!==snap.rows.length) return null;
      return snap;
    } catch(e) {cacheProblem='Cache nie je dostupná v tomto prehliadači';return null;}
  }
  function sameMembership(snap) {
    return snap.rows.length===rows.size&&snap.rows.every(r=>rows.has(r.id));
  }
  function restoreSnapshot(snap) {
    rows.clear();
    for(const r of snap.rows) rows.set(r.id,{...r,errors:[]});
    groupLabel=String(snap.label||groupLabel||'Skupina');
    cacheAt=snap.at;cacheSavedAt=null;
    totals();draw();cacheInfo();
  }
  function saveSnapshot(finished=true) {
    const key=cacheKey();
    if(!key||!rows.size||![...rows.values()].some(r=>r.home!==null)) return;
    try {
      const snapshot={version:4,at:Date.now(),finished,label:groupLabel,rows:[...rows.values()].map(({id,name,home,incoming,knownIncoming})=>({id,name,home,incoming,knownIncoming}))};
      localStorage.setItem(key,JSON.stringify(snapshot));
      cacheSavedAt=snapshot.at;cacheProblem='';cacheAt=null;
    } catch(e) {cacheProblem='Cache sa nepodarilo uložiť';cacheSavedAt=null;}
    cacheInfo();
  }
  const fresh=snap=>snap&&Date.now()-snap.at<CACHE_TTL&&snap.finished===true;
  async function groupOverview(choose=false) {
    const initial = await get(url('overview_villages',{mode:'units',page:-1,group:chosen}));
    const sel = selectedGroup(initial);
    const links = [...initial.querySelectorAll('a.group-menu-item[href], #group_menu a[href]')];
    const groups = new Map();
    for(const a of links) {
      const id = new URL(a.getAttribute('href'),location.href).searchParams.get('group');
      if(id!==null) groups.set(id,a.textContent.trim());
    }
    if(sel?.id !== undefined && sel?.id !== null) groups.set(String(sel.id),sel.label);
    if(choose || (chosen===null && !sel && !groupLabel)) {
      const list=[...groups].map(([id,name])=>id+' – '+name).join('\n');
      const result = prompt('ID skupiny z Prehľady → Jednotky (parameter group= v URL).\nPrázdne = aktuálna skupina uložená v hre.\n'+list,chosen ?? sel?.id ?? '');
      if(result===null) throw Error('Výber skupiny zrušený.');
      if(result.trim() && !/^\d+$/.test(result.trim())) throw Error('ID skupiny musí byť číslo.');
      chosen=result.trim() || null;
      groupLabel = chosen === null ? (sel?.label || 'Aktuálna skupina (server)') : groups.get(chosen) || 'ID '+chosen;
      return chosen===null ? initial : get(url('overview_villages',{mode:'units',page:-1,group:chosen}));
    }
    if(chosen===null && sel?.id!==null && sel?.id!==undefined) chosen=String(sel.id);
    groupLabel=groups.get(chosen) || sel?.label || (chosen===null?'Aktuálna skupina':'ID '+chosen);
    return initial;
  }
  async function incoming(r) {
    const doc = await get(url('overview',{village:r.id}));
    const container = doc.querySelector('#commands_incomings');
    if(!container) {
      if(doc.querySelector('#commands_outgoings, #show_units, #unit_overview_table, #units_home, #overview') && doc.querySelector('#content_value')) {r.incoming=0;return;}
      throw Error('Nepodarilo sa overiť prichádzajúce príkazy.');
    }
    const ids = new Set();
    const commands = [...container.querySelectorAll('[data-command-type="support"]')];
    for(const el of commands) {
      const command = el.closest('[data-command-id]') || el.querySelector('[data-command-id]') || el;
      const id = command.getAttribute('data-command-id') || el.getAttribute('data-command-id');
      if(!/^\d+$/.test(id || '')) {r.errors.push('Podpora bez ID');continue;}
      ids.add(id);
    }
    const unknownRows = [...container.querySelectorAll('.command-row')].filter(tr=>!tr.matches('[data-command-type]') && !tr.querySelector('[data-command-type]'));
    for(const tr of unknownRows) {
      const support = tr.querySelector('img[src*="support"]');
      const link = [...tr.querySelectorAll('a[href]')].find(a=>new URL(a.getAttribute('href'),location.href).searchParams.get('screen')==='info_command');
      if(support && link) {
        const id=new URL(link.getAttribute('href'),location.href).searchParams.get('id');
        if(/^\d+$/.test(id || '')) ids.add(id); else r.errors.push('Podpora bez ID');
      } else if(!tr.querySelector('img[src*="attack"],img[src*="return"]')) r.errors.push('Neznámy typ príkazu');
    }
    await incomingFromIds(r,ids);
  }
  async function incomingFromIds(r,ids) {
    for(const id of ids) {
      try {
        if(blocked || stopped) throw Error('Načítavanie zastavené');
        const cacheKey=r.id+':'+id;
        const cached=commandCache.get(cacheKey);
        if(cached && Date.now()-cached.at<60000) {
          r.knownIncoming+=cached.pop;
          continue;
        }
        const result = await get(url('info_command',{village:r.id,ajax:'details',id}),true);
        const data = result.units || result.response?.units;
        if(!data || typeof data!=='object' || !Object.keys(data).some(u=>['spear','sword','axe','archer','spy','light','marcher','heavy','ram','catapult','knight','snob','militia'].includes(u))) throw Error('Počty nie sú dostupné');
        let subtotal=0;
        for(const u of units) {
          if(!(u in data)) continue;
          const n=number(typeof data[u]==='object'?data[u].count:data[u]);
          if(n===null) throw Error('Neznámy počet '+u);
          subtotal+=n*weights[u];
        }
        r.knownIncoming+=subtotal;
        commandCache.set(cacheKey,{pop:subtotal,at:Date.now()});
        if(commandCache.size>10000) commandCache.delete(commandCache.keys().next().value);
      } catch(e) {r.errors.push('Príkaz '+id+': '+e.message);}
    }
    if(!r.errors.length) r.incoming=r.knownIncoming;
  }
  // Prefer one global overview of arriving supports; validate the structure before using it.
  function overviewPages(doc,mode) {
    const pages = new Set();
    for(const a of doc.querySelectorAll('a[href*="page="]')) {
      const u=new URL(a.getAttribute('href'),location.href), p=u.searchParams.get('page');
      if(u.searchParams.get('mode')===mode && /^\d+$/.test(p||'')) pages.add(p);
    }
    for(const select of doc.querySelectorAll('select[name="page"],select.paged-nav-item')) {
      for(const option of select.options) {
        const val=option.value;
        if(/^\d+$/.test(val)) pages.add(val);
        else if(val.includes('page=')) {
          const u=new URL(val,location.href), p=u.searchParams.get('page');
          if(/^\d+$/.test(p||'')) pages.add(p);
        }
      }
    }
    return pages;
  }
  function parseSupportOverview(doc, result) {
    const table=doc.querySelector('#incomings_table');
    if(!table) throw Error('Prehľad podpôr nie je dostupný');
    const selected=[...doc.querySelectorAll('a[href*="subtype=supports"]')].some(a=>a.matches('.selected,.active,[aria-current="page"]')||a.closest('td.selected,th.selected,li.selected,td.active,li.active'));
    if(!selected) throw Error('Filter podpôr sa nepodarilo overiť');
    const header=[...table.rows].find(tr=>[...tr.cells].some(c=>/^(ciel|target|cil|destination)(?:\s|$)/.test(clean(c.textContent))));
    if(!header) throw Error('Chýba stĺpec cieľa');
    const targetIndex=[...header.cells].findIndex(c=>/^(ciel|target|cil|destination)(?:\s|$)/.test(clean(c.textContent)));
    let count=0;
    for(const tr of table.rows) {
      if(tr===header || tr.querySelector('th') || !tr.cells.length) continue;
      const link=[...tr.querySelectorAll('a[href]')].find(a=>new URL(a.getAttribute('href'),location.href).searchParams.get('screen')==='info_command');
      if(!link) {
        const empty=tr.cells.length===1 && /^(ziadne |no |zadne |nie su |nemas |neexistuju |niesu )/.test(clean(tr.textContent));
        if(empty) continue;
        throw Error('Nerozpoznaný riadok podpory');
      }
      const id=new URL(link.getAttribute('href'),location.href).searchParams.get('id');
      const target=tr.cells[targetIndex];
      if(!/^\d+$/.test(id||'') || !target) throw Error('Chýba cieľ/ID podpory');
      const coord=(target.textContent.match(/\d{3}\|\d{3}/)||[])[0];
      const mapped=[...rows.values()].find(r=>r.name===coord);
      const targetId=villageId(target);
      if(!coord && !targetId) throw Error('Nerozpoznaný cieľ podpory');
      if(mapped && targetId && mapped.id!==targetId && rows.has(targetId)) throw Error('Konflikt cieľa podpory');
      const r=mapped || rows.get(targetId);
      if(r) result.get(r.id).add(id);
      else if(chosen!==null && chosen!=='0') throw Error('Cieľ nie je v načítanej skupine');
      // A filtered-out village is not included in the map.
      count++;
    }
    return count;
  }
  async function bulkSupports() {
    // All selected villages are indexed before assigning supports. Request the same group.
    const all=new Map([...rows.keys()].map(id=>[id,new Set()]));
    const params={mode:'incomings',subtype:'supports',group:chosen??0};
    const first=await get(url('overview_villages',{...params,page:-1}));
    parseSupportOverview(first,all);
    const pending=[...overviewPages(first,'incomings')], seen=new Set();
    while(pending.length) {
      const page=pending.shift();
      if(seen.has(page)) continue;
      seen.add(page);
      if(seen.size>200) throw Error('Príliš veľa strán');
      const doc=await get(url('overview_villages',{...params,page}));
      parseSupportOverview(doc,all);
      for(const n of overviewPages(doc,'incomings')) if(!seen.has(n)) pending.push(n);
    }
    return all;
  }
  function mapViewport() {
    const candidates=[document.getElementById('map_container'),document.getElementById('map'),document.querySelector('.map_container')].filter(Boolean);
    return candidates.find(el=>{const b=el.getBoundingClientRect();return b.width>20&&b.height>20;})||null;
  }
  function iconFor(r) {
    const mapId=idOfMapVillage(mapVillage(r.name));
    for(const id of new Set([mapId,r.id].filter(Boolean))) {
      const el=document.getElementById('map_village_'+id);
      if(el && el.getBoundingClientRect().width>0 && el.getBoundingClientRect().height>0) return el;
    }
    return null;
  }
  function geometry(map,b) {
    const M=window.TWMap, m=M?.map;
    if(!m) return null;
    let dx=Number(M.tileSize?.[0]),dy=Number(M.tileSize?.[1]);
    if(typeof m.pixelByCoord==='function') {
      try {
        const a=m.pixelByCoord(0,0),c=m.pixelByCoord(1,1);
        const sx=Number(c?.[0])-Number(a?.[0]),sy=Number(c?.[1])-Number(a?.[1]);
        if(sx>1&&sy>1){dx=sx;dy=sy;}
      } catch{}
    }
    if(!Number.isFinite(dx)||!Number.isFinite(dy)||dx<=1||dy<=1) return null;
    const scaleX=b.width/(map.clientWidth||b.width),scaleY=b.height/(map.clientHeight||b.height);
    dx*=scaleX;dy*=scaleY;
    if(!Number.isFinite(dx)||!Number.isFinite(dy)||dx<=1||dy<=1) return null;
    // Calibrate against an actual village icon whenever possible (works with browser zoom).
    const anchors=[];
    for(const r of rows.values()) {
      if(!r.name) continue;
      const el=iconFor(r);
      if(!el) continue;
      const p=el.getBoundingClientRect();
      if(p.right<b.left||p.left>b.right||p.bottom<b.top||p.top>b.bottom) continue;
      const [x,y]=r.name.split('|').map(Number);
      anchors.push({x,y,left:p.left+p.width/2,top:p.top+p.height/2});
    }
    if(anchors.length) {
      const a=anchors[0];
      for(const c of anchors.slice(1)) {
        const sx=(c.left-a.left)/(c.x-a.x),sy=(c.top-a.top)/(c.y-a.y);
        if(Number.isFinite(sx)&&sx>dx*.7&&sx<dx*1.3) dx=sx;
        if(Number.isFinite(sy)&&sy>dy*.7&&sy<dy*1.3) dy=sy;
      }
      return {dx,dy,x0:a.left-a.x*dx,y0:a.top-a.y*dy,mode:'kotva'};
    }
    // TWMap position denotes the world pixel at the viewport's top-left corner.
    const pos=m.pos;
    if(!Array.isArray(pos)||!pos.every(v=>Number.isFinite(Number(v)))) return null;
    let offsetX=0,offsetY=0;
    try {
      const p=m.pixelByCoord?.(0,0);
      if(Number.isFinite(Number(p?.[0]))) offsetX=Number(p[0])*scaleX;
      if(Number.isFinite(Number(p?.[1]))) offsetY=Number(p[1])*scaleY;
    } catch{}
    return {dx,dy,x0:b.left-Number(pos[0])*scaleX+offsetX+dx/2,y0:b.top-Number(pos[1])*scaleY+offsetY+dy/2,mode:'TWMap'};
  }
  function position(r,b,geo) {
    const el=iconFor(r);
    if(el) {
      const p=el.getBoundingClientRect();
      if(p.width>0&&p.height>0&&p.right>=b.left&&p.left<=b.right&&p.bottom>=b.top&&p.top<=b.bottom)
        return {x:p.left+p.width/2,y:p.top+p.height/2,mode:'ikona'};
    }
    if(geo && r.name) {
      const [x,y]=r.name.split('|').map(Number);
      const px=geo.x0+x*geo.dx,py=geo.y0+y*geo.dy;
      if(px>=b.left&&px<=b.right&&py>=b.top&&py<=b.bottom) return {x:px,y:py,mode:geo.mode};
    }
    return null;
  }
  function visible(r) {
    const map=mapViewport();
    if(!map) return false;
    const b=map.getBoundingClientRect();
    return !!position(r,b,null);
  }
  async function runWorkers(list,task) {
    const queue=list.slice();
    async function worker() {
      while(queue.length&&!stopped&&!blocked) {
        const index=queue.findIndex(visible);
        const r=queue.splice(index<0?0:index,1)[0];
        await task(r);
      }
    }
    await Promise.all(Array.from({length:Math.min(workers,list.length)},()=>worker()));
  }
  function totals() {
    const all=[...rows.values()];
    const home=all.reduce((a,r)=>a+(r.home ?? 0),0), inc=all.reduce((a,r)=>a+(r.incoming ?? r.knownIncoming),0);
    const hUnknown=all.filter(r=>r.home===null).length, iUnknown=all.filter(r=>r.incoming===null).length;
    q('group').textContent=groupLabel+' · '+all.length+' dedín';
    const list=q('list');
    list.replaceChildren(...all.map(r=>{
      const line=document.createElement('div');
      line.style.cssText='padding:3px 0;border-bottom:1px solid #ffffff22;font-variant-numeric:tabular-nums';
      line.textContent=(r.name||'#'+r.id)+'  |  '+short(r.home)+'  |  +'+(r.incoming===null?'?':short(r.incoming));
      return line;
    }));
    q('total').innerHTML='<div style="color:#86efac;font-size:16px;font-weight:bold">'+fmt(home)+(hUnknown?' + ?':'')+' POP</div><div style="color:#93c5fd;font-size:16px;font-weight:bold">+'+fmt(inc)+(iUnknown?' + ?':'')+' POP</div><div style="margin-top:6px">Spolu: '+fmt(home+inc)+(hUnknown||iUnknown?' + ?':'')+' POP</div><div style="color:#aab8c5">'+((home+inc)/24000).toFixed(2)+' × 24k'+(hUnknown||iUnknown?' (známe minimum)':'')+'</div>';
  }
  let lastMapDiagnostic={};
  function draw() {
    if(stopped) return;
    const map=mapViewport();
    if(!map) {
      q('map-status').textContent='Mapa: kontajner nenájdený';
      return;
    }
    const b=map.getBoundingClientRect(),geo=geometry(map,b);
    Object.assign(layer.style,{left:b.left+'px',top:b.top+'px',width:b.width+'px',height:b.height+'px'});
    const frag=document.createDocumentFragment(), modes={};
    let rendered=0,direct=0;
    for(const r of rows.values()) {
      if(iconFor(r)) direct++;
      const p=position(r,b,geo);
      if(!p) continue;
      const label=document.createElement('div');
      label.style.cssText='position:absolute;transform:translate(-50%,-50%);background:#101820f5;border:1px solid #ffffff99;border-radius:4px;padding:1px 3px;text-align:center;white-space:nowrap;font:bold 11px/12px Arial,sans-serif;box-shadow:0 1px 4px #000b;';
      label.style.left=(p.x-b.left)+'px';
      label.style.top=(p.y-b.top)+'px';
      label.dataset.village=r.id;
      label.innerHTML='<div style="color:#86efac">'+short(r.home)+'</div><div style="color:#93c5fd">+'+(r.incoming===null?(r.knownIncoming?short(r.knownIncoming)+'+?':'?'):short(r.incoming))+'</div>';
      frag.append(label);rendered++;modes[p.mode]=(modes[p.mode]||0)+1;
    }
    layer.replaceChildren(frag);
    q('map-status').textContent='Na mape: '+rendered+' / '+rows.size+' dedín'+(rendered?'':' (posuň na svoju skupinu)');
    lastMapDiagnostic={map:map.id||map.className||'bez ID',size:[b.width,b.height],mapIcons:document.querySelectorAll('[id^="map_village_"]').length,matchedIcons:direct,rendered,modes,twMap:!!window.TWMap,geometry:geo?.mode||'nedostupná',group:groupLabel,rows:rows.size,homeKnown:[...rows.values()].filter(r=>r.home!==null).length,incomingKnown:[...rows.values()].filter(r=>r.incoming!==null).length,example:[...rows.values()].slice(0,3).map(r=>({id:r.id,coords:r.name,home:r.home,incoming:r.incoming}))};
  }
  async function load(choose=false,force=false) {
    if(running || stopped) return;
    running=true; q('refresh').disabled=q('change').disabled=true;
    q('status').textContent='Načítavam skupinu…';
    if(force) commandCache.clear();
    blocked=false; nextRequestAt=0;
    cacheSavedAt=null;
    // Explicit group IDs are safe to restore before the first network request.
    const early=(!choose&&chosen!==null)?readSnapshot():null;
    if(early) {
      restoreSnapshot(early);
      if(!force&&fresh(early)) {
        const unknown=early.rows.filter(r=>r.home===null||r.incoming===null).length;
        q('status').textContent='Načítané z cache'+(unknown?' · neoverené: '+unknown:'')+'. Obnoviť = načítať nový stav.';
        running=false;q('refresh').disabled=q('change').disabled=false;
        return;
      }
    } else if(choose) {
      rows.clear();cacheAt=null;totals();draw();
    }
    cacheInfo();
    try {
      const first=await groupOverview(choose);
      rows.clear();cacheAt=null;parseTable(first);
      totals(); draw();
      const pages=overviewPages(first,'units');
      const declaredCount=[...first.querySelectorAll('#units_table th')].map(c=>clean(c.textContent).match(/^(?:dedina|dediny|village|villages)\s*\(([\d. ]+)\)/)).find(Boolean);
      if(!declaredCount || number(declaredCount[1])!==rows.size) {
        for(const p of pages) {
          parseTable(await get(url('overview_villages',{mode:'units',group:chosen,page:p})));
          totals(); draw();
        }
      }
      if(!rows.size) throw Error('Skupina neobsahuje rozpoznané dediny.');
      if(!force) {
        const snap=readSnapshot();
        if(fresh(snap)&&sameMembership(snap)) {
          restoreSnapshot(snap);
          const unknown=snap.rows.filter(r=>r.home===null||r.incoming===null).length;
          q('status').textContent='Načítané z cache'+(unknown?' · neoverené: '+unknown:'')+'. Obnoviť = načítať nový stav.';
          return;
        }
      }
      totals(); draw();cacheInfo();
      const list=[...rows.values()];
      let i=0, bulk=null, lastCheckpoint=0;
      q('status').textContent='Načítavam súhrn podpôr…';
      try { bulk=await bulkSupports(); } catch(e) {console.info('AURA: záložné načítavanie po dedinách:',e.message);}
      if(bulk) {
        // Villages without incoming support can be completed immediately.
        for(const r of list) if(bulk.get(r.id).size===0) {r.incoming=0;i++;}
        totals();draw();
      }
      const pending=list.filter(r=>r.incoming===null);
      await runWorkers(pending,async r=>{
        if(stopped||blocked) return;
        try {
          if(bulk) await incomingFromIds(r,bulk.get(r.id));
          else await incoming(r);
        } catch(e) {r.errors.push(e.message);}
        ++i;
        q('status').textContent=(bulk?'Podpory (rýchly prehľad): ':'Podpory (záložné načítanie): ')+i+' / '+list.length;
        totals();draw();
        if(!stopped&&!blocked&&Date.now()-lastCheckpoint>3000) {saveSnapshot(false);lastCheckpoint=Date.now();}
      });
      const missing=list.filter(r=>r.home===null||r.incoming===null);
      q('status').textContent=blocked?'Server obmedzil požiadavky – zastavené.':missing.length?'Neoverené údaje: '+missing.length+' dedín. Detaily v konzole.':'Aktualizované '+new Date().toLocaleTimeString('sk-SK');
      if(!stopped&&!blocked) saveSnapshot(true);
      if(missing.length) console.table(missing.map(r=>({id:r.id,coords:r.name,home:r.home,incoming:r.incoming,error:r.errors.join('; ')})));
    } catch(e) { if(!stopped) q('status').textContent='Chyba: '+e.message; console.error('AURA',e); }
    finally { running=false; q('refresh').disabled=q('change').disabled=false; totals(); }
  }
  function close() {stopped=true; controller.abort(); clearInterval(timer);panel.remove();layer.remove();delete window.AURA_DEFF_MAP;}
  window.AURA_DEFF_MAP={close,diagnostics:()=>lastMapDiagnostic};
  q('close').onclick=close;
  q('diagnostic').onclick=()=>prompt('Skopíruj diagnostiku a pošli ju na opravu:',JSON.stringify(lastMapDiagnostic));
  q('refresh').onclick=()=>load(false,true);
  q('change').onclick=()=>load(true);
  timer=setInterval(()=>{draw();cacheInfo();},250);
  await load();
})().catch(e=>{console.error(e);alert('AURA: '+e.message);});
