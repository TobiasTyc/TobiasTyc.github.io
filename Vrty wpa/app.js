/* Vrtný protokol – PWA pro terén. Data zůstávají v telefonu (localStorage), dokud je vrtmistr neodešle. */
(function () {
  'use strict';

  const KLIC = 'vp-protokoly-v1', KLIC_PROFIL = 'vp-profil-v1';
  const XLSX_TYP = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const KROKY = [
    { id: 'hlavicka', nazev: 'Hlavička' },
    { id: 'staveniste', nazev: 'Předání staveniště' },
    { id: 'charakteristika', nazev: 'Charakteristika díla' },
    { id: 'pracovnici', nazev: 'Pracovníci a hodiny' },
    { id: 'doprava', nazev: 'Doprava, materiál, události' },
    { id: 'predani', nazev: 'Předání díla a podpisy' },
    { id: 'odeslat', nazev: 'Kontrola a odeslání' },
  ];
  const HODINY = [['preprava', 'přeprava'], ['udrzba', 'údržba'], ['opravy', 'opravy'], ['priprava', 'příprava + likv.'], ['terenni', 'terénní práce']];

  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const el = (tag, attrs = {}, ...deti) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'class') e.className = v;
      else if (v !== undefined && v !== null) e.setAttribute(k, v);
    }
    deti.flat().forEach(d => e.append(d instanceof Node ? d : document.createTextNode(d)));
    return e;
  };

  /* ------------------------------ ÚLOŽIŠTĚ -------------------------------- */

  function nacti(klic, vychozi) {
    try { const v = localStorage.getItem(klic); return v ? JSON.parse(v) : vychozi; } catch (e) { return vychozi; }
  }
  function uloz(klic, hodnota) {
    try { localStorage.setItem(klic, JSON.stringify(hodnota)); return true; }
    catch (e) { alert('Protokol se nepodařilo uložit do telefonu (plné úložiště?). Odešlete prosím hotové protokoly a staré smažte.'); return false; }
  }
  let protokoly = nacti(KLIC, []);
  let profil = nacti(KLIC_PROFIL, { jmeno: '', stroj: '', vozidlo: '', email: '' });
  let akt = null;          // právě otevřený protokol
  let krok = -1;           // -1 = start
  let soubor = null;       // naposledy vytvořený File
  let casovac = null;

  const ulozProtokoly = () => uloz(KLIC, protokoly);
  function ulozPozdeji() {
    if (!akt) return;
    akt.zmeneno = new Date().toISOString();
    clearTimeout(casovac); casovac = setTimeout(ulozProtokoly, 300);
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  /* ------------------------------ POMOCNÉ --------------------------------- */

  function getPath(o, path) { return path.split('.').reduce((a, k) => (a == null ? undefined : a[k]), o); }
  function setPath(o, path, v) {
    const ks = path.split('.'); let a = o;
    ks.slice(0, -1).forEach((k, i) => { if (a[k] == null) a[k] = /^\d+$/.test(ks[i + 1]) ? [] : {}; a = a[k]; });
    a[ks[ks.length - 1]] = v;
  }
  const dnes = () => new Date().toISOString().slice(0, 10);
  const fmtDatum = iso => (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.split('-').reverse().join('.') : iso || '');
  const cislo = s => { if (s === '' || s == null) return null; const n = Number(String(s).replace(',', '.').replace(/\s/g, '')); return isFinite(n) ? n : null; };
  const fmtCislo = n => (n == null ? '' : String(n).replace('.', ','));
  const novyId = () => 'VP-' + new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14) + '-' + Math.random().toString(36).slice(2, 5).toUpperCase();
  const popis = p => `${p.data.hlavicka.zakazka || 'bez zakázky'} · ${p.data.hlavicka.sonda || '–'}`;

  /* --------------------------- NOVÝ PROTOKOL ------------------------------ */

  function novyProtokol() {
    const posledni = protokoly[0];
    const ph = posledni ? posledni.data.hlavicka : {};
    const data = {
      typ: 'akce',
      id: novyId(),
      hlavicka: {
        zakazka: ph.zakazka || '', nazevAkce: ph.nazevAkce || '', objednatel: ph.objednatel || '',
        objednatelAdresa: ph.objednatelAdresa || '', ig: ph.ig || '',
        datum: dnes(), sonda: '', pocasi: '', vrtmistr: profil.jmeno, typStroje: ph.typStroje || profil.stroj,
      },
      predaniStaveniste: { poznamka1: '', poznamka2: '', misto: '', datum: dnes(),
        predavajiciJmeno: posledni ? posledni.data.predaniStaveniste.predavajiciJmeno : '', predavajiciPodpis: null,
        prebirajiciJmeno: profil.jmeno, prebirajiciPodpis: null },
      charakteristika: { druhVrtani: [{ druh: '', delka: '' }, { druh: '', delka: '' }, { druh: '', delka: '' }],
        pazeni: ['', ''], vystroj: '', odberVzorku: '', celkovaDelka: '', nhpv: '', uhpv: '' },
      predaniDila: { bezVyhrad: true, textVyhrad: '', prebirajiciJmeno: '', prebirajiciPodpis: null, vrtmistrPodpis: null },
      pracovnici: posledni
        ? posledni.data.pracovnici.map(w => ({ funkce: w.funkce, jmeno: w.jmeno }))
        : [{ funkce: 'VM', jmeno: profil.jmeno }, { funkce: 'VD', jmeno: '' }, { funkce: 'VD', jmeno: '' }],
      doprava: [{ trasa: '', km: null, vozidlo: profil.vozidlo }],
      material: '', udalosti: 'Bez mimořádných událostí.',
    };
    const p = { id: data.id, stav: 'rozpracovano', zmeneno: new Date().toISOString(), data };
    protokoly.unshift(p); ulozProtokoly();
    otevri(p, 0);
  }

  /* ------------------------------ NAVIGACE -------------------------------- */

  function otevri(p, k) { akt = p; soubor = null; naplnFormular(); jdi(k); }

  function jdi(k) {
    krok = k;
    $$('section[data-screen]').forEach(s => (s.hidden = true));
    const start = k < 0;
    $(start ? '[data-screen="start"]' : `[data-screen="${KROKY[k].id}"]`).hidden = false;
    $('#nav').hidden = start;
    $('#btnZpet').hidden = start;
    $('#nadpis').textContent = start ? 'Vrtný protokol' : KROKY[k].nazev;
    $('#podnadpis').textContent = start ? 'GEOSTAR · protokol k akci' : popis(akt);
    $('#krok').textContent = start ? '' : `${k + 1} / ${KROKY.length}`;
    $('#btnPredchozi').textContent = k === 0 ? '‹ Seznam' : '‹ Zpět';
    $('#btnDalsi').hidden = k === KROKY.length - 1;
    if (start) { akt = null; vykresliSeznam(); }
    if (!start && KROKY[k].id === 'odeslat') vykresliSouhrn();
    if (!start && KROKY[k].id === 'predani') aktualizujVyhrady();
    window.scrollTo(0, 0);
  }

  $('#btnDalsi').addEventListener('click', () => { ulozProtokoly(); jdi(Math.min(krok + 1, KROKY.length - 1)); });
  $('#btnPredchozi').addEventListener('click', () => { ulozProtokoly(); jdi(krok - 1); });
  $('#btnZpet').addEventListener('click', () => { ulozProtokoly(); jdi(-1); });

  /* ------------------------------ FORMULÁŘ -------------------------------- */

  $$('[data-k]').forEach(inp => {
    const k = inp.dataset.k;
    inp.addEventListener(inp.type === 'checkbox' ? 'change' : 'input', () => {
      if (!akt) return;
      setPath(akt.data, k, inp.type === 'checkbox' ? inp.checked : inp.value);
      if (k === 'predaniDila.bezVyhrad') aktualizujVyhrady();
      if (k === 'hlavicka.zakazka' || k === 'hlavicka.sonda') $('#podnadpis').textContent = popis(akt);
      ulozPozdeji();
    });
  });

  function naplnFormular() {
    $$('[data-k]').forEach(inp => {
      const v = getPath(akt.data, inp.dataset.k);
      if (inp.type === 'checkbox') inp.checked = !!v; else inp.value = v == null ? '' : v;
    });
    podpisy.forEach(pd => pd.nacti());
    vykresliPracovniky();
    vykresliDopravu();
    $('#poOdeslani').hidden = true;
  }

  function aktualizujVyhrady() { $('#vyhradyBox').hidden = !!akt.data.predaniDila.bezVyhrad; }

  /* ------------------------------ PODPISY --------------------------------- */

  const podpisy = $$('.podpis').map(box => {
    const cesta = box.dataset.podpis;
    const canvas = el('canvas', { width: 600, height: 180 });
    const ctx = canvas.getContext('2d');
    const smazat = el('button', { class: 'btn mini', type: 'button' }, 'Smazat');
    box.append(el('div', { class: 'popis' }, el('span', {}, box.dataset.popis), smazat), canvas);
    let kreslim = false, posledni = null, zmena = false;

    const bod = e => { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) * canvas.width / r.width, y: (e.clientY - r.top) * canvas.height / r.height }; };
    canvas.addEventListener('pointerdown', e => { kreslim = true; zmena = true; posledni = bod(e); canvas.setPointerCapture(e.pointerId);
      ctx.beginPath(); ctx.arc(posledni.x, posledni.y, 2.5, 0, Math.PI * 2); ctx.fillStyle = '#0d1b3e'; ctx.fill(); });
    canvas.addEventListener('pointermove', e => {
      if (!kreslim) return;
      const b = bod(e);
      ctx.strokeStyle = '#0d1b3e'; ctx.lineWidth = 5; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath(); ctx.moveTo(posledni.x, posledni.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      posledni = b;
    });
    const konec = () => {
      if (!kreslim) return; kreslim = false;
      if (zmena && akt) { setPath(akt.data, cesta, canvas.toDataURL('image/png')); box.classList.add('ma'); ulozPozdeji(); }
    };
    canvas.addEventListener('pointerup', konec); canvas.addEventListener('pointercancel', konec); canvas.addEventListener('pointerleave', konec);
    smazat.addEventListener('click', () => { ctx.clearRect(0, 0, canvas.width, canvas.height); box.classList.remove('ma');
      if (akt) { setPath(akt.data, cesta, null); ulozPozdeji(); } });

    return {
      nacti() {
        ctx.clearRect(0, 0, canvas.width, canvas.height); zmena = false;
        const url = akt && getPath(akt.data, cesta);
        box.classList.toggle('ma', !!url);
        if (url) { const img = new Image(); img.onload = () => ctx.drawImage(img, 0, 0, canvas.width, canvas.height); img.src = url; }
      },
    };
  });

  /* ----------------------------- PRACOVNÍCI ------------------------------- */

  function vykresliPracovniky() {
    const box = $('#pracovnici'); box.replaceChildren();
    akt.data.pracovnici.forEach((w, i) => {
      const celkem = el('span');
      const prepocet = () => {
        const s = HODINY.reduce((a, [k]) => a + (w[k] || 0), 0);
        celkem.textContent = `celkem ${fmtCislo(s)} h`;
        soucetHodin();
      };
      const pole = (k, popisek, attrs = {}) => el('label', {}, popisek, el('input', Object.assign({
        value: k === 'premie' || HODINY.some(h => h[0] === k) ? fmtCislo(w[k]) : (w[k] || ''),
        oninput: e => { w[k] = attrs.inputmode === 'decimal' ? cislo(e.target.value) : e.target.value; prepocet(); ulozPozdeji(); },
      }, attrs)));
      box.append(el('div', { class: 'card' },
        el('div', { class: 'card-head' }, `Pracovník ${i + 1}`, celkem,
          el('button', { class: 'btn mini del', type: 'button', onclick: () => {
            if (confirm('Odebrat pracovníka?')) { akt.data.pracovnici.splice(i, 1); vykresliPracovniky(); ulozPozdeji(); } } }, 'Odebrat')),
        el('div', { class: 'grid2' }, pole('funkce', 'Funkce', { list: 'funkceList', placeholder: 'VD' }), pole('jmeno', 'Jméno')),
        el('div', { class: 'grid5' }, HODINY.map(([k, p]) => pole(k, p, { inputmode: 'decimal' }))),
        el('div', { class: 'grid2' }, pole('premie', 'Návrh prémie %', { inputmode: 'decimal' }), el('span'))));
      prepocet();
    });
    if (!$('#funkceList')) document.body.append(el('datalist', { id: 'funkceList' }, el('option', { value: 'VM' }), el('option', { value: 'VD' })));
    $('#btnPridatPrac').disabled = akt.data.pracovnici.length >= 6;
    soucetHodin();
  }
  function soucetHodin() {
    const s = akt.data.pracovnici.reduce((a, w) => a + HODINY.reduce((b, [k]) => b + (w[k] || 0), 0), 0);
    $('#soucetHodin').textContent = `Celkem všichni: ${fmtCislo(s)} h`;
  }
  $('#btnPridatPrac').addEventListener('click', () => {
    if (akt.data.pracovnici.length < 6) { akt.data.pracovnici.push({ funkce: 'VD', jmeno: '' }); vykresliPracovniky(); ulozPozdeji(); }
  });

  /* ------------------------------- DOPRAVA -------------------------------- */

  function vykresliDopravu() {
    const box = $('#doprava'); box.replaceChildren();
    akt.data.doprava.forEach((t, i) => {
      const pole = (k, popisek, attrs = {}) => el('label', {}, popisek, el('input', Object.assign({
        value: k === 'km' ? fmtCislo(t.km) : (t[k] || ''),
        oninput: e => { t[k] = k === 'km' ? cislo(e.target.value) : e.target.value; ulozPozdeji(); },
      }, attrs)));
      box.append(el('div', { class: 'card' },
        el('div', { class: 'card-head' }, `Jízda ${i + 1}`,
          el('button', { class: 'btn mini del', type: 'button', onclick: () => { akt.data.doprava.splice(i, 1); vykresliDopravu(); ulozPozdeji(); } }, 'Odebrat')),
        pole('trasa', 'Trasa', { placeholder: 'Brno – Ukázkov a zpět' }),
        el('div', { class: 'grid2' }, pole('km', 'km', { inputmode: 'decimal' }), pole('vozidlo', 'Vozidlo'))));
    });
    $('#btnPridatJizdu').disabled = akt.data.doprava.length >= 3;
  }
  $('#btnPridatJizdu').addEventListener('click', () => {
    if (akt.data.doprava.length < 3) { akt.data.doprava.push({ trasa: '', km: null, vozidlo: profil.vozidlo }); vykresliDopravu(); ulozPozdeji(); }
  });

  /* ------------------------- KONTROLA A ODESLÁNÍ -------------------------- */

  function chybi() {
    const d = akt.data, h = d.hlavicka, out = [];
    if (!h.zakazka) out.push(['Číslo zakázky', 0]);
    if (!h.objednatel) out.push(['Objednatel', 0]);
    if (!h.datum) out.push(['Datum', 0]);
    if (!h.sonda) out.push(['Označení sondy', 0]);
    if (!h.vrtmistr) out.push(['Vrtmistr', 0]);
    if (!d.predaniDila.vrtmistrPodpis) out.push(['Podpis vrtmistra', 5]);
    return out;
  }
  function varovani() {
    const d = akt.data, out = [];
    if (!d.predaniStaveniste.predavajiciPodpis) out.push(['Podpis předávajícího staveniště', 1]);
    if (!d.predaniDila.prebirajiciPodpis) out.push(['Podpis objednatele při předání díla', 5]);
    if (!d.predaniDila.bezVyhrad && !d.predaniDila.textVyhrad) out.push(['Text výhrad', 5]);
    return out;
  }

  function vykresliSouhrn() {
    const d = akt.data, h = d.hlavicka;
    const hod = d.pracovnici.reduce((a, w) => a + HODINY.reduce((b, [k]) => b + (w[k] || 0), 0), 0);
    const km = d.doprava.reduce((a, t) => a + (t.km || 0), 0);
    const radky = [['Zakázka', h.zakazka], ['Akce', h.nazevAkce], ['Objednatel', h.objednatel], ['Datum', fmtDatum(h.datum)],
      ['Sonda', h.sonda], ['Celková délka', d.charakteristika.celkovaDelka], ['Hodiny celkem', fmtCislo(hod) + ' h'], ['Doprava', fmtCislo(km) + ' km']];
    $('#souhrn').replaceChildren(...radky.map(([a, b]) => el('div', { class: 'souhrn-radek' }, el('span', {}, a), el('b', {}, b || '–'))));
    const c = chybi(), v = varovani();
    $('#chybi').replaceChildren(
      ...c.map(([t, k]) => el('p', { class: 'chyba' }, '✗ Chybí: ', el('button', { class: 'link', onclick: () => jdi(k) }, t))),
      ...v.map(([t, k]) => el('p', { class: 'muted small' }, '⚠ Není vyplněno: ', el('button', { class: 'link', onclick: () => jdi(k) }, t))));
    $('#btnVytvorit').disabled = c.length > 0;
    $('#poOdeslani').hidden = !soubor;
  }

  function exportZaznam(d) {
    const z = JSON.parse(JSON.stringify(d));
    z.hlavicka.datum = fmtDatum(z.hlavicka.datum);
    z.predaniStaveniste.datum = fmtDatum(z.predaniStaveniste.datum);
    return z;
  }
  function nazevSouboru(d) {
    const h = d.hlavicka;
    return ('VP_' + [h.zakazka, h.sonda, h.datum].filter(Boolean).join('_')).replace(/[^\p{L}\p{N}_.-]+/gu, '-') + '.xlsx';
  }

  let sablona = null;
  async function nactiSablonu() {
    if (!sablona) { const r = await fetch('sablona-akce.xlsx'); if (!r.ok) throw new Error('Šablona není k dispozici.'); sablona = await r.arrayBuffer(); }
    return sablona;
  }

  $('#btnVytvorit').addEventListener('click', async () => {
    const tl = $('#btnVytvorit'); tl.disabled = true; tl.textContent = 'Vytvářím…';
    try {
      ulozProtokoly();
      const blob = await window.VPXlsx.vytvorProtokolAkce(await nactiSablonu(), exportZaznam(akt.data));
      soubor = new File([blob], nazevSouboru(akt.data), { type: XLSX_TYP });
      if (akt.stav === 'rozpracovano') akt.stav = 'vytvoreno';
      akt.soubor = soubor.name; ulozProtokoly();
      ukazPoOdeslani();
      await sdilej();
    } catch (e) {
      alert('Protokol se nepodařilo vytvořit: ' + e.message);
    } finally { tl.disabled = false; tl.textContent = 'Vytvořit protokol a odeslat znovu'; }
  });

  const umiSdilet = f => !!(navigator.canShare && navigator.canShare({ files: [f] }));

  async function sdilej() {
    if (umiSdilet(soubor)) {
      try {
        await navigator.share({ files: [soubor], title: soubor.name, text: `Protokol o provedení vrtných prací – ${popis(akt)}` });
        oznacOdeslano();
        return;
      } catch (e) {
        if (e.name === 'AbortError') return;           // uživatel sdílení zrušil
        if (e.name === 'NotAllowedError') { $('#navodOdeslani').textContent = 'Klepněte na „Sdílet soubor“.'; $('#btnStahnout').textContent = 'Sdílet soubor'; return; }
      }
    }
    stahni();
  }
  function stahni() {
    const a = el('a', { href: URL.createObjectURL(soubor), download: soubor.name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
  function ukazPoOdeslani() {
    $('#poOdeslani').hidden = false;
    $('#nazevSouboru').textContent = soubor.name;
    $('#navodOdeslani').textContent = umiSdilet(soubor)
      ? 'V nabídce sdílení zvolte Outlook, Gmail nebo Teams a pošlete soubor do kanceláře.'
      : 'Soubor je ve Stažených souborech. Otevřete e-mail a soubor přiložte.';
    $('#btnStahnout').textContent = umiSdilet(soubor) ? 'Sdílet soubor znovu' : 'Stáhnout soubor znovu';
    const h = akt.data.hlavicka;
    $('#btnEmail').href = `mailto:${encodeURIComponent(profil.email || '')}?subject=${encodeURIComponent(`Vrtný protokol ${h.zakazka} ${h.sonda} ${fmtDatum(h.datum)}`)}&body=${encodeURIComponent(`Dobrý den,\nv příloze posílám protokol o provedení vrtných prací (${soubor.name}).\n\n${h.vrtmistr}`)}`;
    $('#btnEmail').hidden = !profil.email;
  }
  $('#btnStahnout').addEventListener('click', () => (umiSdilet(soubor) ? sdilej() : stahni()));
  $('#btnOznacitOdeslano').addEventListener('click', () => { oznacOdeslano(); jdi(-1); });
  function oznacOdeslano() { if (!akt) return; akt.stav = 'odeslano'; akt.odeslano = new Date().toISOString(); ulozProtokoly(); }

  /* ------------------------------ SEZNAM ---------------------------------- */

  const STAVY = { rozpracovano: 'rozpracováno', vytvoreno: 'neodesláno', odeslano: 'odesláno' };
  function vykresliSeznam() {
    const box = $('#seznam'); box.replaceChildren();
    if (!protokoly.length) box.append(el('p', { class: 'muted' }, 'Zatím žádné protokoly.'));
    protokoly.forEach((p, i) => {
      const h = p.data.hlavicka;
      box.append(el('div', { class: 'polozka' },
        el('div', { class: 'txt', onclick: () => otevri(p, p.stav === 'rozpracovano' ? 0 : KROKY.length - 1) },
          el('div', { class: 't1' }, popis(p)),
          el('div', { class: 't2' }, `${fmtDatum(h.datum)} · ${h.nazevAkce || h.objednatel || ''}`)),
        el('span', { class: 'stav ' + p.stav }, STAVY[p.stav]),
        el('button', { class: 'btn mini del', type: 'button', 'aria-label': 'Smazat', onclick: () => {
          const varovani = p.stav === 'odeslano' ? '' : '\nPozor: protokol ještě NEBYL odeslán!';
          if (confirm(`Smazat protokol ${popis(p)} z telefonu?${varovani}`)) { protokoly.splice(i, 1); ulozProtokoly(); vykresliSeznam(); }
        } }, '✕')));
    });
    const n = protokoly.filter(p => p.stav !== 'odeslano').length;
    $('#neodeslane').hidden = !n;
    $('#neodeslane').textContent = `Neodeslané protokoly: ${n}. Nezapomeňte je poslat do kanceláře.`;
  }

  /* ------------------------------ PROFIL ---------------------------------- */

  [['#profilJmeno', 'jmeno'], ['#profilStroj', 'stroj'], ['#profilVozidlo', 'vozidlo'], ['#profilEmail', 'email']].forEach(([s, k]) => {
    const inp = $(s); inp.value = profil[k] || '';
    inp.addEventListener('input', () => { profil[k] = inp.value.trim(); uloz(KLIC_PROFIL, profil); $('#btnNovy').disabled = !profil.jmeno; });
  });
  $('#btnNovy').disabled = !profil.jmeno;
  $('#btnNovy').addEventListener('click', novyProtokol);

  $('#btnZaloha').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify({ profil, protokoly }, null, 1)], { type: 'application/json' });
    const a = el('a', { href: URL.createObjectURL(blob), download: `zaloha_protokolu_${dnes()}.json` });
    document.body.append(a); a.click(); a.remove();
  });

  /* --------------------------- ONLINE / OFFLINE --------------------------- */

  const online = () => { const b = $('#online'); b.textContent = navigator.onLine ? 'online' : 'offline'; b.classList.toggle('off', !navigator.onLine); };
  window.addEventListener('online', online); window.addEventListener('offline', online); online();

  if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));

  // pro automatické testy
  window.VP = { get akt() { return akt; }, exportZaznam, nactiSablonu };

  jdi(-1);
})();
