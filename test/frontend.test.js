'use strict';

// Brave headless no arranca en este equipo (se queda colgado sin volcar el DOM),
// asi que aqui se comprueba lo que si se puede comprobar de forma fiable:
// que el JS del cliente no busca ids que el HTML no tiene, que no quedan
// restos de depuracion, y que las hojas de estilo y scripts existen de verdad.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(RAIZ, 'public', 'index.html'), 'utf8');
const JS = fs.readFileSync(path.join(RAIZ, 'public', 'app.js'), 'utf8');
const CSS = fs.readFileSync(path.join(RAIZ, 'public', 'styles.css'), 'utf8');
const SW = fs.readFileSync(path.join(RAIZ, 'public', 'sw.js'), 'utf8');

test('el HTML declara charset utf-8, para que las tildes se vean bien', () => {
  assert.match(HTML, /<meta\s+charset=["']utf-8["']/i);
  assert.match(HTML, /<html[^>]+lang=["']es["']/i);
  assert.match(HTML, /<meta[^>]+viewport/i, 'sin viewport se ve fatal en pantalla pequena');
});

test('el titulo de la pestana no esta vacio', () => {
  const m = /<title>([^<]+)<\/title>/i.exec(HTML);
  assert.ok(m, 'falta el <title>');
  assert.ok(m[1].trim().length > 3, `titulo demasiado corto: "${m[1]}"`);
});

test('todos los ficheros que carga la pagina existen', () => {
  const rutas = [...HTML.matchAll(/(?:src|href)=["']([^"':#]+)["']/gi)].map((m) => m[1]);
  assert.ok(rutas.length >= 2, 'debe enlazar al menos el css y el js');
  for (const r of rutas) {
    const destino = path.join(RAIZ, 'public', r.replace(/^\.?\//, ''));
    assert.ok(fs.existsSync(destino), `la pagina carga ${r} pero no existe`);
  }
});

test('ningun id que busca app.js falta, ni en el HTML ni creado por el propio JS', () => {
  const idsHtml = new Set([...HTML.matchAll(/\bid=["']([^"']+)["']/g)].map((m) => m[1]));

  // app.js accede al DOM con el helper $('#id'), no con getElementById.
  const pedidos = new Set();
  for (const m of JS.matchAll(/\$\(\s*['"]#([A-Za-z0-9_-]+)['"]\s*\)/g)) pedidos.add(m[1]);
  for (const m of JS.matchAll(/getElementById\(\s*['"]([^'"]+)['"]\s*\)/g)) pedidos.add(m[1]);
  for (const m of JS.matchAll(/querySelector\(\s*['"]#([A-Za-z0-9_-]+)['"]\s*\)/g)) pedidos.add(m[1]);

  assert.ok(pedidos.size > 10, `esperaba muchos ids usados, encontré ${pedidos.size}`);

  // Los ids del modal y de los botones que se generan al vuelo no estan en el
  // HTML: se inyectan con innerHTML. Cuenta como existir que el propio JS los cree.
  const idsCreadosPorJs = new Set([...JS.matchAll(/\bid=["']([A-Za-z0-9_-]+)["']/g)].map((m) => m[1]));
  // Tambien vale crearlos con createElement + .id = '...' (asi nace el bloc).
  for (const m of JS.matchAll(/\.id\s*=\s*['"]([A-Za-z0-9_-]+)['"]/g)) idsCreadosPorJs.add(m[1]);

  const faltan = [...pedidos].filter((id) => !idsHtml.has(id) && !idsCreadosPorJs.has(id));
  assert.deepStrictEqual(
    faltan,
    [],
    `app.js busca estos ids que no estan ni en index.html ni los crea el propio JS: ${faltan.join(', ')}`,
  );
});

test('los data-vista del menu tienen su seccion y su funcion de pintado', () => {
  const enMenu = [...HTML.matchAll(/data-vista=["']([^"']+)["']/g)].map((m) => m[1]);
  assert.ok(enMenu.length >= 4, `esperaba varias vistas, hay ${enMenu.length}`);

  // app.js conmuta con $('#vista-' + estado.vista), asi que ese id tiene que existir.
  assert.match(JS, /#vista-\$\{estado\.vista\}|'#vista-'/, 'app.js deberia elegir la vista por id');
  for (const v of enMenu) {
    assert.ok(HTML.includes(`id="vista-${v}"`), `falta la seccion id="vista-${v}"`);
  }

  // Y cada vista tiene que tener su funcion de pintado en el mapa de pintadores.
  const mapa = /const pintadores = \{([^}]*)\}/.exec(JS);
  assert.ok(mapa, 'no encuentro el mapa de pintadores');
  for (const v of enMenu) {
    assert.match(mapa[1], new RegExp(`\\b${v}\\s*:\\s*pintar\\w+`), `la vista "${v}" no tiene funcion de pintado`);
  }
});

test('la pestana Gimnasio desaparecio del menu, del HTML y de los pintadores', () => {
  assert.ok(!/data-vista=["']gimnasio["']/.test(HTML), 'el menu sigue enlazando a gimnasio');
  assert.ok(!HTML.includes('id="vista-gimnasio"'), 'queda la seccion de la vista de gimnasio');
  const mapa = /const pintadores = \{([^}]*)\}/.exec(JS);
  assert.ok(mapa, 'no encuentro el mapa de pintadores');
  assert.ok(!/\bgimnasio\s*:/.test(mapa[1]), 'sigue habiendo un pintador de gimnasio');
  assert.ok(!/data-vista=["']gimnasio["']/.test(JS), 'app.js sigue cambiando a la vista gimnasio');
});

test('no quedan restos de depuracion en el codigo que se entrega', () => {
  for (const [nombre, texto] of [['app.js', JS], ['styles.css', CSS], ['index.html', HTML]]) {
    assert.doesNotMatch(texto, /console\.log\(/, `${nombre} tiene un console.log`);
    assert.doesNotMatch(texto, /\bdebugger\b/, `${nombre} tiene un debugger`);
    // FIXME/XXX nunca son palabras espanolas; TODO solo cuenta si va seguido de
    // dos puntos o parentesis, porque "sustituye TODO lo que tengas" es texto.
    assert.doesNotMatch(texto, /\bFIXME\b|\bXXX\b/, `${nombre} tiene un FIXME o XXX`);
    assert.doesNotMatch(texto, /\bTODO\b\s*[:(]/, `${nombre} tiene un TODO sin hacer`);
    // Una funcion vacia es el sintoma de un stub.
    assert.doesNotMatch(texto, /function\s+\w+\s*\([^)]*\)\s*\{\s*\}/, `${nombre} tiene una funcion vacia`);
  }
});

test('los ficheros van en UTF-8 sin caracteres rotos', () => {
  for (const nombre of ['app.js', 'styles.css', 'index.html']) {
    const buf = fs.readFileSync(path.join(RAIZ, 'public', nombre));
    const txt = buf.toString('utf8');
    assert.ok(!txt.includes('\uFFFD'), `${nombre} tiene caracteres rotos (U+FFFD): utf-8 mal guardado`);
  }
  assert.match(JS, /[áéíóúñ¿¡]/, 'el JS deberia llevar tildes y signos de apertura en espanol');
});

test('no se cuela ingles en la interfaz', () => {
  const sueltos = [...JS.matchAll(/>\s*([A-Za-z][A-Za-z ]*?[A-Za-z])\s*</g)].map((m) => m[1]);
  const sospechosos = sueltos.filter((s) => /\bsemester\b|\bhomework\b|\btoday\b|\bclass\b|\bsubject\b/i.test(s));
  assert.deepStrictEqual(sospechosos, [], `ingles en la interfaz: ${sospechosos.join(', ')}`);
});

test('el JS usa await donde toca: no hay fetch sin promesa que esperar', () => {
  assert.match(JS, /async function api\(/, 'la funcion api debe ser async');
  assert.match(JS, /await fetch\(/, 'la peticion debe esperarse con await');
  assert.match(JS, /await cargar\(/, 'tras mutar hay que recargar el estado');
  // Ningun fetch puede quedar colgando: todos pasan por api().
  const fetchs = [...JS.matchAll(/\bfetch\(/g)];
  const porApi = [...JS.matchAll(/await fetch\(/g)];
  assert.strictEqual(
    fetchs.length,
    porApi.length,
    `hay ${fetchs.length} fetch() y solo ${porApi.length} con await: alguno se queda sin esperar`,
  );
});

test('la URL de Google se manda al servidor, nunca se guarda en el navegador', () => {
  assert.doesNotMatch(JS, /localStorage[^;]*google/i, 'la URL privada no debe ir a localStorage');
  assert.doesNotMatch(JS, /sessionStorage[^;]*google/i, 'ni a sessionStorage');
  assert.match(JS, /\/api\/config/, 'la config se guarda por la API');
  assert.match(JS, /googleIcalUrl/, 'el formulario tiene que ofrecer el campo');
});

test('el tema oscuro es el que se aplica por defecto', () => {
  // El oscuro no se activa con una clase: es el valor por defecto de las variables.
  const fondo = /--fondo:\s*(#[0-9a-f]{3,8})/i.exec(CSS);
  assert.ok(fondo, 'debe existir la variable --fondo');
  const hex = fondo[1];
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const luz = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  assert.ok(luz < 0.25, `el fondo por defecto es claro (luz ${luz.toFixed(2)}), deberia ser oscuro`);
  assert.match(CSS, /--acento\s*:/, 'debe haber un color de acento');
  assert.doesNotMatch(HTML, /data-tema\s*=\s*["']claro["']/i, 'no debe arrancar en claro');
});

test('el HTML no incrusta datos del usuario: todo viene de la API', () => {
  assert.doesNotMatch(HTML, /https:\/\/calendar\.google\.com\/calendar\/ical\//, 'no debe haber una iCal de ejemplo incrustada');
  assert.doesNotMatch(HTML, /BEGIN:VCALENDAR/, 'no debe haber un ICS incrustado');
});

test('el CSS es utilizable en movil: hay consultas de medios y unidades relativas', () => {
  assert.match(CSS, /@media/, 'sin @media no se adapta');
  assert.match(CSS, /rem|%|clamp\(/, 'debe usar unidades relativas');
});

test('la PWA se actualiza sola sin borrar los datos del usuario', () => {
  assert.match(SW, /const VERSION = 'unicalender-v1\.3\.1'/, 'la version de la cache debe cambiar con la release');
  assert.match(SW, /deRed\(req\)\.catch\(\(\) => caches\.match\(req\)\)/, 'los assets van a la red y solo usan la cache si falla');
  assert.doesNotMatch(SW, /caches\.match\(req\)\.then\(\(cached\) => \{\s*if \(cached\) return cached/, 'no se puede servir el JS viejo desde la cache');
  assert.doesNotMatch(SW, /indexedDB/, 'el service worker no debe tocar los datos guardados en IndexedDB');
});
