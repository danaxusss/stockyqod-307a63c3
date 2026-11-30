import { describe, expect, it } from 'vitest';
import {
  candidateScore, cutOnWord, posterCopy, rankCandidates, searchQuery, TITLE_MAX,
} from '../../supabase/functions/_shared/productCopy';
import {
  blankCanvas, blit, cardRows, fitTitle, layoutOverlay, paintRect, placeCutout, POSTER_HEIGHT, POSTER_WIDTH,
  PRODUCT_ZONE, TITLE_BOX, TITLE_MAX_SIZE, TITLE_MIN_SIZE,
} from '../../supabase/functions/_shared/posterLayout';

// Text of the automatic product posters: title and specs from catalogue
// names, the web search query and ranking, and the layout of the text layer.

const copyOf = (name: string, brand = '', barcode = 'REF-1') => posterCopy({ barcode, name, brand });
const specs = (name: string, brand = '') => Object.fromEntries(copyOf(name, brand).specs.map(s => [s.label, s.value]));

describe('posterCopy on real catalogue names', () => {
  it('capacity', () => {
    const copy = copyOf('FRITEUSE 8L avec robinet', 'FIMAR');
    expect(copy.title).toBe('FRITEUSE AVEC ROBINET');
    expect(copy.brand).toBe('FIMAR');
    expect(copy.reference).toBe('REF-1');
    expect(copy.specs).toEqual([{ label: 'Capacité', value: '8 L' }]);
  });

  it('dimensions after DIM, small numbers in centimetres', () => {
    const copy = copyOf('PLAQUE GRILLADE GAZ A POSER CHROMEE DIM 80*65*29.5');
    expect(copy.title).toBe('PLAQUE GRILLADE GAZ A POSER CHROMEE');
    expect(copy.specs).toEqual([{ label: 'Dimensions', value: '80 × 65 × 29.5 cm' }]);
  });

  it('power in watts', () => {
    const copy = copyOf('Plaque Induction Professionnelle 3500 W');
    expect(copy.title).toBe('PLAQUE INDUCTION PROFESSIONNELLE');
    expect(copy.specs).toEqual([{ label: 'Puissance', value: '3500 W' }]);
  });

  it('dimensions glued to a temperature range; counts stay in the title', () => {
    const copy = copyOf('SURGELATEUR 5 PLAQUES 784*800*900TEM+3-18');
    expect(copy.title).toBe('SURGELATEUR 5 PLAQUES');
    expect(copy.specs[0]).toEqual({ label: 'Dimensions', value: '784 × 800 × 900 mm' });
    expect(specs('SURGELATEUR 5 PLAQUES 784*800*900TEM+3-18')).toMatchObject({ Température: '+3 / -18 °C', Plaques: '5' });
  });

  it('keeps the words as written (no spelling fixes) and drops the brand', () => {
    const copy = copyOf('CUISINIERE 6 FEUX SUR FOUR CAZ SFERA PRIMIUM 1200*705*900', 'SFERA');
    expect(copy.title).toBe('CUISINIERE 6 FEUX SUR FOUR CAZ PRIMIUM');
    expect(copy.specs[0]).toEqual({ label: 'Dimensions', value: '1200 × 705 × 900 mm' });
    expect(specs('CUISINIERE 6 FEUX SUR FOUR CAZ SFERA PRIMIUM 1200*705*900').Feux).toBe('6');
  });

  it('double capacity, kW, voltage and a dangling DIM', () => {
    const copy = copyOf('FRITEUSE ELECT DOUBLE A POSER 8+8L 18KW 380V DIM');
    expect(copy.title).toBe('FRITEUSE ELECT DOUBLE A POSER');
    expect(copy.specs).toEqual([
      { label: 'Puissance', value: '18 kW' },
      { label: 'Capacité', value: '8 + 8 L' },
      { label: 'Alimentation', value: '380 V' },
    ]);
  });

  it('doors and a large capacity', () => {
    const copy = copyOf('ARMOIRE 2 PORTES NEGATIVE  VENTILLE GN 1300 L');
    expect(copy.title).toBe('ARMOIRE 2 PORTES NEGATIVE VENTILLE GN');
    expect(specs('ARMOIRE 2 PORTES NEGATIVE  VENTILLE GN 1300 L')).toEqual({ Capacité: '1300 L', Portes: '2' });
  });

  it('GN size and steel grade, accents kept in capitals', () => {
    const copy = copyOf('CHARIOT À GLISSIÈRES GN1/1 17 AISI 202');
    expect(copy.title).toBe('CHARIOT À GLISSIÈRES GN 1/1 17');
    expect(specs('CHARIOT À GLISSIÈRES GN1/1 17 AISI 202')).toEqual({ Format: 'GN 1/1', Acier: 'AISI 202' });
  });

  it('a height suffix on dimensions', () => {
    const copy = copyOf('VITRINE A GLACE 1 ETAGE DROP-IN REFRIGEREE DIM 1250*800*1170H');
    expect(copy.title).toBe('VITRINE A GLACE 1 ETAGE DROP-IN REFRIGEREE');
    expect(copy.specs[0]).toEqual({ label: 'Dimensions', value: '1250 × 800 × 1170 mm' });
  });

  it('kilograms', () => {
    const copy = copyOf('MACHINE A GLACONS 88 KG');
    expect(copy.title).toBe('MACHINE A GLACONS');
    expect(copy.specs).toEqual([{ label: 'Capacité', value: '88 kg' }]);
  });

  it('origin words and brand noise go, a GN layout is not a dimension', () => {
    expect(copyOf('RAPE FROMAGE ELECTRIQUE 220V FIMAR ITALY', 'FIMAR').title).toBe('RAPE FROMAGE ELECTRIQUE');
    expect(copyOf('FOUR A GAZ 10 NIVEAUX 600*400 UNOX ITALY', 'UNOX').title).toBe('FOUR A GAZ 10 NIVEAUX');
    expect(copyOf('FRITEUSE GAZ 1 BAC 24Lt SUR PLACARD DIM 400*930*850 ATTUK', "B'ENS ATTUK").title).toBe('FRITEUSE GAZ 1 BAC SUR PLACARD');
    const tapas = copyOf('VITRINE A TAPAS 7*1/4 GN DIM 1500*335*426mm ROTOR');
    expect(tapas.title).toBe('VITRINE A TAPAS 7*1/4 GN ROTOR');
    expect(tapas.specs).toEqual([{ label: 'Dimensions', value: '1500 × 335 × 426 mm' }]);
    expect(copyOf('COMPTOIR REFRIGERE DIM 2000*600*1050 DOCRILUC ESPAGNE', 'DOCRILUC').title).toBe('COMPTOIR REFRIGERE');
  });

  it('a brand name that is also the designation is kept as the first word', () => {
    expect(copyOf('TRANCHEUR 195', 'HACHOIR-POUSSOI-TRANCHEUR').title).toBe('TRANCHEUR 195');
  });

  it('never invents a value, and keeps titles short on a word boundary', () => {
    expect(copyOf('MIXEUR PROFESSIONNEL').specs).toEqual([]);
    const long = copyOf('MEUBLE SELF SERVICE CHAUD ENCASTRABLE AVEC VITRE DE PROTECTION ET ECLAIRAGE LED INTEGRE');
    expect(long.title.length).toBeLessThanOrEqual(TITLE_MAX);
    expect('MEUBLE SELF SERVICE CHAUD ENCASTRABLE AVEC VITRE DE PROTECTION ET ECLAIRAGE LED INTEGRE'.startsWith(long.title)).toBe(true);
    expect(long.title.endsWith(' ')).toBe(false);
    expect(cutOnWord('ABC DEF GHI', 7)).toBe('ABC DEF');
    expect(copyOf('', '', 'X1').title).toBe('X1');
  });
});

describe('web search', () => {
  it('builds a query from brand, reference and a short designation', () => {
    expect(searchQuery({ barcode: 'GR8', name: 'RAPE FROMAGE ELECTRIQUE 220V FIMAR ITALY', brand: 'FIMAR' }))
      .toBe('FIMAR GR8 RAPE FROMAGE ELECTRIQUE');
    expect(searchQuery({ barcode: 'XB813G', name: 'FOUR A GAZ 10 NIVEAUX 600*400 UNOX ITALY', brand: 'UNOX' }))
      .toBe('UNOX XB813G FOUR GAZ NIVEAUX');
  });

  it('ranks big photos naming the reference first, marketplaces and tiny images last', () => {
    const product = { barcode: 'XB813G', name: 'FOUR A GAZ 10 NIVEAUX', brand: 'UNOX' };
    const official = { url: 'https://www.unox.com/img/xb813g.jpg', width: 1200, height: 1200, title: 'UNOX XB813G four', source: 'unox.com' };
    const shop = { url: 'https://shop.example/p/four.jpg', width: 1000, height: 900, title: 'Four gaz 10 niveaux', source: 'shop.example' };
    const market = { url: 'https://m.media-amazon.com/images/x.jpg', width: 1500, height: 1500, title: 'UNOX XB813G', source: 'amazon.fr' };
    const tiny = { url: 'https://unox.com/thumb.jpg', width: 200, height: 150, title: 'UNOX XB813G', source: 'unox.com' };
    const banner = { url: 'https://unox.com/banner.jpg', width: 3000, height: 600, title: 'UNOX', source: 'unox.com' };
    expect(candidateScore(official, product)).toBeGreaterThan(candidateScore(market, product));
    expect(candidateScore(shop, product)).toBeGreaterThan(candidateScore(tiny, product));
    const ranked = rankCandidates([tiny, banner, market, shop, official], product);
    expect(ranked[0].url).toBe(official.url);
    // Too small for ingest_photo, or a banner: last whatever they mention.
    expect(ranked.slice(-2).map(c => c.url).sort()).toEqual([banner.url, tiny.url].sort());
    expect(typeof ranked[0].score).toBe('number');
  });

  it('does not reward short numeric references found by accident', () => {
    const product = { barcode: '69976', name: 'MIXEUR PROFESSIONNEL', brand: 'LACOR' };
    const a = { url: 'https://x.example/69976.jpg', width: 900, height: 900, title: '' };
    const b = { url: 'https://x.example/other.jpg', width: 900, height: 900, title: '' };
    expect(candidateScore(a, product)).toBe(candidateScore(b, product));
  });
});

// A font-free measure: every character is 0.6 em wide.
const mono = (text: string, size: number) => Array.from(text).length * size * 0.6;

describe('poster layout', () => {
  it('places a cut-out in the product zone, bottom-aligned, never blown up past 1.25x', () => {
    const wide = placeCutout(900, 300);
    expect(wide).toEqual({ x: 90, y: 700, width: 900, height: 300 });
    const tall = placeCutout(400, 800);
    expect(tall.height).toBe(600);
    expect(tall.width).toBe(300);
    expect(tall.x).toBe(PRODUCT_ZONE.x + 300);
    expect(tall.y + tall.height).toBe(1000);
    const small = placeCutout(200, 200);
    expect([small.width, small.height]).toEqual([250, 250]);
    expect(small.y + small.height).toBe(1000);
  });

  it('fits short titles on one line at the largest size', () => {
    expect(fitTitle('FRITEUSE AVEC ROBINET', mono)).toEqual({ lines: ['FRITEUSE AVEC ROBINET'], size: TITLE_MAX_SIZE, shortened: false });
  });

  it('wraps on two balanced lines between words, never after a number', () => {
    const fit = fitTitle('FRITEUSE GAZ 1 BAC SUR PLACARD AVEC FILTRE', mono);
    expect(fit.lines).toHaveLength(2);
    expect(fit.lines.join(' ')).toBe('FRITEUSE GAZ 1 BAC SUR PLACARD AVEC FILTRE');
    for (const line of fit.lines) expect(mono(line, fit.size)).toBeLessThanOrEqual(TITLE_BOX.width);
    expect(fit.lines[0].endsWith(' 1')).toBe(false);
  });

  it('shrinks down to 40 px, then shortens on a word with an ellipsis', () => {
    const long = 'ARMOIRE REFRIGEREE AVEC GLISSIERES EMBOUTIES DOUBLE PORTE VITREE ECLAIRAGE LED ET SERRURE INOX';
    const fit = fitTitle(long, mono);
    expect(fit.size).toBe(TITLE_MIN_SIZE);
    expect(fit.shortened).toBe(true);
    expect(fit.lines.length).toBeLessThanOrEqual(2);
    expect(fit.lines[fit.lines.length - 1].endsWith('…')).toBe(true);
    for (const line of fit.lines) expect(mono(line, fit.size)).toBeLessThanOrEqual(TITLE_BOX.width);
    // Every word shown is a whole word of the title.
    for (const word of fit.lines.join(' ').replace('…', '').split(' ')) expect(long.split(' ')).toContain(word);
  });

  it('builds 2 to 4 card rows: reference and brand first, then two specs', () => {
    const copy = posterCopy({ barcode: 'AT9FG400', name: 'FRITEUSE GAZ 1 BAC 24Lt SUR PLACARD DIM 400*930*850', brand: 'ATTUK' });
    expect(cardRows(copy)).toEqual([
      { label: 'Référence', value: 'AT9FG400' },
      { label: 'Marque', value: 'ATTUK' },
      { label: 'Dimensions', value: '400 × 930 × 850 mm' },
      { label: 'Capacité', value: '24 L' },
    ]);
    expect(cardRows(posterCopy({ barcode: 'P1', name: 'MIXEUR', brand: 'LACOR' }))).toHaveLength(2);
  });

  it('lays out brand, title and card inside their zones', () => {
    const copy = posterCopy({ barcode: 'AT9FG400', name: 'FRITEUSE GAZ 1 BAC 24Lt SUR PLACARD DIM 400*930*850', brand: 'ATTUK' });
    const layout = layoutOverlay(copy, mono);
    expect([layout.width, layout.height]).toEqual([POSTER_WIDTH, POSTER_HEIGHT]);
    const brand = layout.texts.filter(t => t.centerY === 207);
    expect(brand.map(t => t.text).join('')).toBe('ATTUK');
    // Centred: as much room left of the first letter as right of the last.
    const last = brand[brand.length - 1];
    const left = brand[0].x, right = POSTER_WIDTH - (last.x + mono(last.text, last.size));
    expect(Math.abs(left - right)).toBeLessThanOrEqual(1);
    const title = layout.texts.filter(t => t.size === layout.title.size && t.centerY > 207 && t.centerY < 400);
    expect(title.length).toBe(layout.title.lines.length);
    for (const line of title) {
      expect(line.centerY - line.size / 2).toBeGreaterThanOrEqual(TITLE_BOX.top - 10);
      expect(line.centerY + line.size / 2).toBeLessThanOrEqual(380);
    }
    // Card: fill + 4 border strips + 3 separators for 4 rows, bottom at 1264.
    expect(layout.rects).toHaveLength(8);
    const fill = layout.rects[0];
    expect(fill).toMatchObject({ x: 130, y: 1264 - 4 * 54, width: 820, height: 216 });
    expect(fill.color[3]).toBe(Math.round(255 * 0.62));
    const labels = layout.texts.filter(t => t.x === 156).map(t => t.text);
    expect(labels).toEqual(['Référence :', 'Marque :', 'Dimensions :', 'Capacité :']);
    const values = layout.texts.filter(t => t.x === 386).map(t => t.text);
    expect(values).toEqual(['AT9FG400', 'ATTUK', '400 × 930 × 850 mm', '24 L']);
    // Nothing below the card: no footer line.
    expect(Math.max(...layout.texts.map(t => t.centerY))).toBeLessThan(1264);
  });

  it('shrinks then shortens a value too long for its column', () => {
    const copy = { title: 'X', brand: 'B', reference: 'R'.repeat(60), specs: [] };
    const value = layoutOverlay(copy, mono).texts.find(t => t.x === 386)!;
    expect(value.size).toBe(18);
    expect(value.text.endsWith('…')).toBe(true);
    expect(386 + mono(value.text, value.size)).toBeLessThanOrEqual(950);
  });

  it('paints rectangles and text with source-over alpha on a transparent canvas', () => {
    const canvas = blankCanvas(4, 4);
    paintRect(canvas, { x: 0, y: 0, width: 4, height: 4, color: [0, 0, 0, 158] });
    expect(Array.from(canvas.data.slice(0, 4))).toEqual([0, 0, 0, 158]);
    paintRect(canvas, { x: 1, y: 1, width: 1, height: 1, color: [245, 196, 0, 255] });
    expect(Array.from(canvas.data.slice(20, 24))).toEqual([245, 196, 0, 255]);
    const glyph = { width: 1, height: 1, data: new Uint8ClampedArray([255, 255, 255, 128]) };
    blit(canvas, glyph, 2, 2);
    const mixed = Array.from(canvas.data.slice((2 * 4 + 2) * 4, (2 * 4 + 2) * 4 + 4));
    expect(mixed[3]).toBeGreaterThan(158);
    expect(mixed[0]).toBeGreaterThan(150);
    blit(canvas, glyph, 10, 10); // outside: ignored
  });
});
