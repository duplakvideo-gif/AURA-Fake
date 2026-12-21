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
  panel.style.cssText = 'position:fixed;top:88px;right:15px;z-index:10000;background:#151b20;color:#fff;border:1px solid #536571;border-radius:8px;padding:12px;width:255px;font:12px Arial,sans-serif;box-shadow:0 4px 24px #0007';
  panel.innerHTML = '<div style="font-size:15px;font-weight:bold;color:#8effbe">AURA DEFF MAP V2 <button type="button" data-close style="float:right">×</button></div><div data-group style="margin:9px 0"></div><div data-total></div><div data-status style="margin:10px 0;color:#d4dbe2"></div><button type="button" data-refresh>Obnoviť</button> <button type="button" data-change>Skupina</button><div style="margin-top:8px;color:#aab8c5">Zelená: v dedine · Modrá: prichádza<br>TJ × 4 · ? = neoverené</div>';
  document.body.append(panel);
  const layer = document.createElement('div');
  layer.style.cssText = 'position:fixed;pointer-events:none;z-index:9000;overflow:hidden';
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
  function villageId(row) {
    for(const a of row.querySelectorAll('a[href]')) {
      const href = new URL(a.getAttribute('href'),location.href);
      if(!/\(\d{3}\|\d{3}\)/.test(a.textContent)) continue;
      const id = href.searchParams.get('screen') === 'info_village' ? href.searchParams.get('id') : href.searchParams.get('village');
      if(/^\d+$/.test(id || '')) return id;
      const quick = a.querySelector('[data-id]') || a.closest('[data-id]');
      if(quick && /^\d+$/.test(quick.dataset.id || '')) return quick.dataset.id;
    }
    const quick = row.querySelector('.quickedit-vn[data-id]');
    return quick && /^\d+$/.test(quick.dataset.id || '') ? quick.dataset.id : null;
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
        id=found; name=(tr.textContent.match(/\d{3}\|\d{3}/)||[''])[0];
        if(!rows.has(id)) rows.set(id,{id,name,home:null,incoming:null,knownIncoming:0,errors:[]});
      }
      if(!id) continue;
      const tds = [...tr.cells];
      if(!tds.some(c=>['v dedine','in village','ve vesnici'].includes(clean(c.textContent)))) continue;
      const cells = tds.filter(c=>c.classList.contains('unit-item') || /\bunit-item-/.test(c.className));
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
  function visible(r) {
    const el=document.getElementById('map_village_'+r.id);
    const map=document.querySelector('#map_container')||document.querySelector('#map');
    if(!el||!map||!map.contains(el)) return false;
    const a=el.getBoundingClientRect(),b=map.getBoundingClientRect();
    return a.width>0&&a.height>0&&a.right>=b.left&&a.left<=b.right&&a.bottom>=b.top&&a.top<=b.bottom;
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
    q('total').innerHTML='<div style="color:#86efac;font-size:16px;font-weight:bold">'+fmt(home)+(hUnknown?' + ?':'')+' POP</div><div style="color:#93c5fd;font-size:16px;font-weight:bold">+'+fmt(inc)+(iUnknown?' + ?':'')+' POP</div><div style="margin-top:6px">Spolu: '+fmt(home+inc)+(hUnknown||iUnknown?' + ?':'')+' POP</div><div style="color:#aab8c5">'+((home+inc)/24000).toFixed(2)+' × 24k'+(hUnknown||iUnknown?' (známe minimum)':'')+'</div>';
  }
  function draw() {
    if(stopped) return;
    const map=document.querySelector('#map_container') || document.querySelector('#map');
    if(!map) return;
    const b=map.getBoundingClientRect();
    Object.assign(layer.style,{left:b.left+'px',top:b.top+'px',width:b.width+'px',height:b.height+'px'});
    const frag=document.createDocumentFragment();
    for(const [id,r] of rows) {
      const village=document.getElementById('map_village_'+id);
      if(!village || !map.contains(village)) continue;
      const p=village.getBoundingClientRect();
      if(!p.width || !p.height || p.right<b.left || p.left>b.right || p.bottom<b.top || p.top>b.bottom) continue;
      const label=document.createElement('div');
      label.style.cssText='position:absolute;transform:translate(-50%,-100%);background:#101820ef;border:1px solid #ffffff50;border-radius:3px;padding:1px 3px;text-align:center;white-space:nowrap;font:bold 10px/12px Arial,sans-serif;box-shadow:0 1px 3px #0008;';
      label.style.left=(p.left+p.width/2-b.left)+'px';
      label.style.top=(p.top-b.top+5)+'px';
      label.innerHTML='<div style="color:#86efac">'+short(r.home)+'</div><div style="color:#93c5fd">+'+(r.incoming===null?(r.knownIncoming?short(r.knownIncoming)+'+?':'?'):short(r.incoming))+'</div>';
      frag.append(label);
    }
    layer.replaceChildren(frag);
  }
  async function load(choose=false) {
    if(running || stopped) return;
    running=true; q('refresh').disabled=q('change').disabled=true;
    q('status').textContent='Načítavam skupinu…'; rows.clear(); totals();
    blocked=false; nextRequestAt=0;
    try {
      const first=await groupOverview(choose);
      parseTable(first);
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
      totals(); draw();
      const list=[...rows.values()];
      let i=0, bulk=null;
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
      });
      const missing=list.filter(r=>r.home===null||r.incoming===null);
      q('status').textContent=blocked?'Server obmedzil požiadavky – zastavené.':missing.length?'Neoverené údaje: '+missing.length+' dedín. Detaily v konzole.':'Aktualizované '+new Date().toLocaleTimeString('sk-SK');
      if(missing.length) console.table(missing.map(r=>({id:r.id,coords:r.name,home:r.home,incoming:r.incoming,error:r.errors.join('; ')})));
    } catch(e) { if(!stopped) q('status').textContent='Chyba: '+e.message; console.error('AURA',e); }
    finally { running=false; q('refresh').disabled=q('change').disabled=false; totals(); }
  }
  function close() {stopped=true; controller.abort(); clearInterval(timer);panel.remove();layer.remove();delete window.AURA_DEFF_MAP;}
  window.AURA_DEFF_MAP={close};
  q('close').onclick=close;
  q('refresh').onclick=()=>load(false);
  q('change').onclick=()=>load(true);
  timer=setInterval(draw,250);
  await load();
})().catch(e=>{console.error(e);alert('AURA: '+e.message);});
