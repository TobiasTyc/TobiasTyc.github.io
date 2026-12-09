/* Vyplnění šablony protokolu (.xlsx) přímo v telefonu – bez externích knihoven.
 * Šablona sablona-akce.xlsx je ZIP bez komprese (připraví ji nastroje/priprav_sablonu.ps1).
 * Mapování buněk odpovídá Office Scriptu VyplnProtokol.osts.ts (protokol k akci). */
(function (global) {
  'use strict';

  const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const NS_XDR = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing';
  const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
  const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const NS_PKG = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const REL_IMAGE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image';
  const enc = new TextEncoder();
  const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
  const ser = d => { const s = new XMLSerializer().serializeToString(d); return s.startsWith('<?xml') ? s : DECL + s; };
  const dec = new TextDecoder();

  /* ------------------------------- ZIP ------------------------------------ */

  async function unzip(buf) {
    const u8 = new Uint8Array(buf);
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Šablona není platný ZIP.');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const files = new Map();
    for (let n = 0; n < count; n++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('Poškozený adresář ZIP.');
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
      const lho = dv.getUint32(p + 42, true);
      const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
      const start = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true);
      let data = u8.slice(start, start + csize);
      if (method === 8) {
        if (typeof DecompressionStream === 'undefined') throw new Error('Šablona je komprimovaná a prohlížeč neumí deflate.');
        const s = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        data = new Uint8Array(await new Response(s).arrayBuffer());
      } else if (method !== 0) throw new Error('Nepodporovaná komprese ZIP: ' + method);
      files.set(name, data);
      p += 46 + nlen + xlen + clen;
    }
    return files;
  }

  const CRC = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  function crc32(u8) { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }

  /** Zabalí soubory do ZIP bez komprese (Excel to bez problémů otevře). */
  function zip(files) {
    const now = new Date();
    const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    const parts = [], central = [];
    let offset = 0;
    // [Content_Types].xml musí být první
    const names = [...files.keys()].sort((a, b) => (a === '[Content_Types].xml' ? -1 : b === '[Content_Types].xml' ? 1 : 0));
    for (const name of names) {
      const data = files.get(name), nb = enc.encode(name), crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
      lh.setUint16(8, 0, true); lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true);
      lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true);
      lh.setUint16(26, nb.length, true); lh.setUint16(28, 0, true);
      parts.push(new Uint8Array(lh.buffer), nb, data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
      ch.setUint16(10, 0, true); ch.setUint16(12, dosTime, true); ch.setUint16(14, dosDate, true);
      ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true);
      ch.setUint16(28, nb.length, true); ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), nb);
      offset += 30 + nb.length + data.length;
    }
    const cdSize = central.reduce((a, b) => a + b.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, names.length, true); end.setUint16(10, names.length, true);
    end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, new Uint8Array(end.buffer)],
      { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }

  /* ------------------------------ BUŇKY ----------------------------------- */

  function colNum(col) { let n = 0; for (const ch of col) n = n * 26 + ch.charCodeAt(0) - 64; return n; }
  function splitRef(ref) { const m = /^([A-Z]+)(\d+)$/.exec(ref); return { col: m[1], row: +m[2] }; }

  class Sheet {
    constructor(xml) { this.doc = new DOMParser().parseFromString(xml, 'application/xml'); }
    cell(ref) {
      const { col, row } = splitRef(ref);
      const sd = this.doc.getElementsByTagNameNS(NS, 'sheetData')[0];
      let r = [...sd.children].find(e => +e.getAttribute('r') === row);
      if (!r) {
        r = this.doc.createElementNS(NS, 'row'); r.setAttribute('r', row);
        sd.insertBefore(r, [...sd.children].find(e => +e.getAttribute('r') > row) || null);
      }
      let c = [...r.children].find(e => e.getAttribute('r') === ref);
      if (!c) {
        c = this.doc.createElementNS(NS, 'c'); c.setAttribute('r', ref);
        r.insertBefore(c, [...r.children].find(e => colNum(splitRef(e.getAttribute('r')).col) > colNum(col)) || null);
      }
      while (c.firstChild) c.removeChild(c.firstChild);
      c.removeAttribute('t');
      return c;
    }
    set(ref, v) {
      if (v === undefined || v === null || v === '' || (typeof v === 'number' && !isFinite(v))) return;
      const c = this.cell(ref);
      if (typeof v === 'number') {
        const e = this.doc.createElementNS(NS, 'v'); e.textContent = String(v); c.appendChild(e);
      } else {
        c.setAttribute('t', 'inlineStr');
        const is = this.doc.createElementNS(NS, 'is'), t = this.doc.createElementNS(NS, 't');
        t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
        t.textContent = String(v); is.appendChild(t); c.appendChild(is);
      }
    }
    formula(ref, f, value) {
      const c = this.cell(ref);
      const fe = this.doc.createElementNS(NS, 'f'); fe.textContent = f; c.appendChild(fe);
      const ve = this.doc.createElementNS(NS, 'v'); ve.textContent = String(value); c.appendChild(ve);
    }
    toBytes() { return enc.encode(ser(this.doc)); }
  }

  /* ------------------------------ POMOCNÉ ---------------------------------- */

  const xmlEsc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const num = v => (typeof v === 'number' && isFinite(v) ? v : undefined);
  function dataUrlToBytes(url) {
    const b64 = url.slice(url.indexOf(',') + 1), bin = atob(b64), u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }
  function cistyNazevListu(s) { return s.replace(/[\[\]:*?\/\\']/g, '-').replace(/\s+/g, ' ').trim(); }

  /** Nahradí zástupný obrázek PODPIS_* skutečným podpisem (nový soubor + nový vztah). */
  function vlozPodpisy(files, podpisy) {
    let n = 1;
    for (const name of [...files.keys()].filter(f => /^xl\/drawings\/drawing\d+\.xml$/.test(f))) {
      const relsName = name.replace('drawings/', 'drawings/_rels/') + '.rels';
      const doc = new DOMParser().parseFromString(dec.decode(files.get(name)), 'application/xml');
      const rels = new DOMParser().parseFromString(dec.decode(files.get(relsName)), 'application/xml');
      let zmena = false;
      for (const pic of [...doc.getElementsByTagNameNS(NS_XDR, 'pic')]) {
        const jmeno = pic.getElementsByTagNameNS(NS_XDR, 'cNvPr')[0].getAttribute('name');
        const obr = podpisy[jmeno];
        if (!obr) continue;
        const media = `xl/media/podpis${n}.png`, rid = `rIdPodpis${n}`;
        files.set(media, dataUrlToBytes(obr));
        const rel = rels.createElementNS(NS_PKG, 'Relationship');
        rel.setAttribute('Id', rid); rel.setAttribute('Type', REL_IMAGE); rel.setAttribute('Target', `../media/podpis${n}.png`);
        rels.documentElement.appendChild(rel);
        pic.getElementsByTagNameNS(NS_A, 'blip')[0].setAttributeNS(NS_R, 'r:embed', rid);
        zmena = true; n++;
      }
      if (zmena) {
        files.set(name, enc.encode(ser(doc)));
        files.set(relsName, enc.encode(ser(rels)));
      }
    }
  }

  /* --------------------------- PROTOKOL K AKCI ----------------------------- */

  /**
   * @param {ArrayBuffer} sablona  obsah sablona-akce.xlsx
   * @param {object} z            záznam (schéma jako ukazkovy_zaznam_akce.json, data ve tvaru dd.mm.yyyy)
   * @returns {Promise<Blob>}
   */
  async function vytvorProtokolAkce(sablona, z) {
    const files = await unzip(sablona);
    const s1 = new Sheet(dec.decode(files.get('xl/worksheets/sheet1.xml')));
    const s2 = new Sheet(dec.decode(files.get('xl/worksheets/sheet2.xml')));
    const h = z.hlavicka || {}, p = z.predaniStaveniste || {}, c = z.charakteristika || {}, d = z.predaniDila || {};

    s1.set('C5', h.objednatel); s1.set('C6', h.objednatelAdresa);
    s1.set('G3', h.datum); s1.set('G5', h.pocasi);
    s1.set('A8', h.zakazka); s1.set('C8', h.nazevAkce); s1.set('F8', h.sonda);
    s1.set('A10', h.vrtmistr); s1.set('C10', h.ig); s1.set('F10', h.typStroje);

    s1.set('A18', p.poznamka1); s1.set('A19', p.poznamka2);
    if (p.misto) s1.set('A20', 'V ' + p.misto);
    if (p.datum) s1.set('C20', 'dne ' + p.datum);
    s1.set('A23', p.predavajiciJmeno); s1.set('D24', p.prebirajiciJmeno);

    (c.druhVrtani || []).slice(0, 3).forEach((x, i) => { s1.set('B' + (27 + i), x.druh); s1.set('E' + (27 + i), x.delka); });
    (c.pazeni || []).slice(0, 2).forEach((t, i) => s1.set('B' + (30 + i), t));
    s1.set('B32', c.vystroj); s1.set('B33', c.odberVzorku);
    s1.set('B34', c.celkovaDelka); s1.set('E34', c.nhpv); s1.set('G34', c.uhpv);

    s1.set('C37', d.bezVyhrad ? '- bez výhrad' : '- s následujícími výhradami:');
    if (!d.bezVyhrad) s1.set('A38', d.textVyhrad);
    s1.set('A42', d.prebirajiciJmeno);

    const sl = ['D', 'E', 'F', 'G', 'H'], kl = ['preprava', 'udrzba', 'opravy', 'priprava', 'terenni'];
    // prázdné řádky (bez jména a bez hodin) vynecháme
    (z.pracovnici || []).filter(w => w.jmeno || kl.some(k => num(w[k]) !== undefined)).slice(0, 6).forEach((w, i) => {
      const r = 5 + i;
      s2.set('A' + r, w.funkce); s2.set('B' + r, w.jmeno);
      let suma = 0;
      kl.forEach((k, j) => { const v = num(w[k]); if (v !== undefined) { s2.set(sl[j] + r, v); suma += v; } });
      s2.formula('I' + r, `SUM(D${r}:H${r})`, suma);
      s2.set('J' + r, num(w.premie));
    });
    (z.doprava || []).slice(0, 3).forEach((t, i) => {
      const r = 12 + i;
      s2.set('C' + r, t.trasa); s2.set('F' + r, num(t.km)); s2.set('I' + r, t.vozidlo);
    });
    s2.set('A17', z.material); s2.set('A24', z.udalosti);

    files.set('xl/worksheets/sheet1.xml', s1.toBytes());
    files.set('xl/worksheets/sheet2.xml', s2.toBytes());

    vlozPodpisy(files, {
      PODPIS_PREDAVAJICI: p.predavajiciPodpis,
      PODPIS_PREBIRAJICI: p.prebirajiciPodpis,
      PODPIS_DILO_OBJEDNATEL: d.prebirajiciPodpis,
      PODPIS_DILO_VRTMISTR: d.vrtmistrPodpis,
      PODPIS_VRTMISTR_STR2: d.vrtmistrPodpis,
    });

    // názvy listů: „datum sonda s1“ / „s2“ (strana 1 a 2)
    const zaklad = cistyNazevListu(`${h.datum || ''} ${h.sonda || ''}`).slice(0, 24) || 'protokol';
    const n1 = `${zaklad} s1`, n2 = `${zaklad} s2`;
    let wb = dec.decode(files.get('xl/workbook.xml'));
    wb = wb.replace('name="protokol-akce1"', `name="${xmlEsc(n1)}"`)
      .replace('name="protokol-akce2"', `name="${xmlEsc(n2)}"`)
      .replace(/'protokol-akce2'!/g, `'${xmlEsc(n2)}'!`)
      .replace(/<mc:AlternateContent[^>]*><mc:Choice Requires="x15"><x15ac:absPath[^>]*\/><\/mc:Choice><\/mc:AlternateContent>/, '')
      .replace(/<calcPr([^/]*)\/>/, (m, a) => (/fullCalcOnLoad/.test(a) ? m : `<calcPr${a} fullCalcOnLoad="1"/>`));
    files.set('xl/workbook.xml', enc.encode(wb));
    if (files.has('docProps/app.xml')) {
      files.set('docProps/app.xml', enc.encode(dec.decode(files.get('docProps/app.xml'))
        .replace('>protokol-akce1<', `>${xmlEsc(n1)}<`).replace('>protokol-akce2<', `>${xmlEsc(n2)}<`)));
    }
    // metadata: ID záznamu v názvu dokumentu (podle něj importní makro hlídá duplicity)
    const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    files.set('docProps/core.xml', enc.encode(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
      `<dc:title>${xmlEsc(z.id || '')}</dc:title><dc:subject>Protokol o provedení vrtných prací</dc:subject>` +
      `<dc:creator>${xmlEsc(h.vrtmistr || '')}</dc:creator><cp:lastModifiedBy>${xmlEsc(h.vrtmistr || '')}</cp:lastModifiedBy>` +
      `<dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified>` +
      '</cp:coreProperties>'));

    return zip(files);
  }

  global.VPXlsx = { vytvorProtokolAkce, unzip, zip };
})(self);
