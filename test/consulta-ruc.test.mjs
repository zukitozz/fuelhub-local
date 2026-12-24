// Pruebas de la consulta de RUC/DNI con respuestas simuladas y numeros inventados: npm test (Node 22.18 o superior)
import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { buscarContribuyente, rucValido } from '../src/utils/consulta-ruc.ts';
import { armarDireccion, mensajeSinDatos, situacionSunat } from '../src/utils/contribuyente.ts';

const CLAVE = 'clave-de-prueba';
let llamadas, logs, responder;

// Cada prueba usa un DNI distinto porque la cache vive en el modulo
let siguiente = 0;
const dni = () => String(++siguiente).padStart(8, '0');

const sinDireccion = { tipoVia: null, nombreVia: null, codigoZona: null, tipoZona: null, numero: null, interior: null, lote: null, departamento: null, manzana: null, kilometro: null };
const ficha = (cambios = {}) => ({
    ruc: '20100000009', razonSocial: 'EMPRESA DE EJEMPLO S.A.C.', estado: 'ACTIVO', condicion: 'HABIDO', ubigeo: '010130',
    direccion: sinDireccion, enPadron: true, fueraDePadronDesde: null, actualizadoEn: '2026-12-23T22:39:28.833Z', ...cambios,
});
const json = (status, cuerpo) => () => new Response(JSON.stringify(cuerpo), { status });
const noEncontrado = json(404, { type: 'urn:consulta-ruc:ruc-no-encontrado', title: 'x', status: 404 });

beforeEach(() => {
    process.env.CONSULTA_RUC_URL = 'https://api.test/v1/';
    process.env.CONSULTA_RUC_API_KEY = CLAVE;
    llamadas = []; logs = [];
    mock.method(globalThis, 'fetch', async (url, opciones) => { llamadas.push({ url, opciones }); return responder(); });
    mock.method(console, 'error', (...partes) => logs.push(partes.join(' ')));
});
afterEach(() => mock.restoreAll());

test('numero invalido no llama a la API', async () => {
    for (const n of ['', '0', '1234567', '123456789', '2010000000A', '20100000001', '10-34567']) {
        assert.deepEqual(await buscarContribuyente(n), { tipo: 'numero-invalido' }, n);
    }
    assert.equal(llamadas.length, 0);
    assert.equal(rucValido('20131312955'), true);
});

test('el DNI viaja con sus ceros iniciales y el RUC sale de la respuesta', async () => {
    responder = json(200, ficha());
    const n = dni();
    const r = await buscarContribuyente(` ${n} `);
    assert.equal(llamadas[0].url, `https://api.test/v1/ruc/${n}`);
    assert.equal(llamadas[0].opciones.headers['x-api-key'], CLAVE);
    assert.equal(r.contribuyente.ruc, '20100000009');
});

test('un 200 conserva null, ubigeo con cero inicial y estados desconocidos', async () => {
    const f = ficha({ razonSocial: null, estado: 'ESTADO NUEVO' });
    responder = json(200, f);
    assert.deepEqual(await buscarContribuyente(dni()), { tipo: 'encontrado', contribuyente: f });
});

test('la situacion alerta si no es activo, habido y en padron', () => {
    assert.equal(situacionSunat(ficha()).alerta, false);
    assert.equal(situacionSunat(ficha({ estado: 'NUM. INTERNO IDENTIF', condicion: 'NO APLICABLE' })).alerta, true);
    assert.equal(situacionSunat(ficha({ condicion: 'NO HABIDO' })).alerta, true);
    assert.equal(situacionSunat(ficha({ enPadron: false })).alerta, true);
});

test('404 con el type esperado: no encontrado, sin reintentos, en cache 10 minutos', async () => {
    responder = noEncontrado;
    const n = dni();
    assert.deepEqual(await buscarContribuyente(n), { tipo: 'no-encontrado' });
    await buscarContribuyente(n);
    assert.equal(llamadas.length, 1);
    const ahora = Date.now();
    mock.method(Date, 'now', () => ahora + 10 * 60 * 1000 + 1000);
    await buscarContribuyente(n);
    assert.equal(llamadas.length, 2);
});

test('403 Forbidden es error de configuracion, sin clave ni numero en el log', async () => {
    responder = json(403, { message: 'Forbidden' });
    const n = dni();
    assert.deepEqual(await buscarContribuyente(n), { tipo: 'no-disponible' });
    assert.equal(llamadas.length, 1);
    assert.match(logs.join(), /configuracion/);
    assert.ok(!logs.join().includes(CLAVE) && !logs.join().includes(n));
});

test('403 de ruta y 404 sin type son error de integracion', async () => {
    for (const r of [json(403, { message: 'Missing Authentication Token' }), json(404, { message: 'Not Found' })]) {
        logs = []; responder = r;
        assert.deepEqual(await buscarContribuyente(dni()), { tipo: 'no-disponible' });
        assert.match(logs.join(), /integracion/);
    }
    assert.equal(llamadas.length, 2);
});

test('429, 5xx, red y tiempo agotado se reintentan 2 veces y no quedan en cache', async () => {
    const fallas = [json(429, {}), json(503, {}), () => { throw new TypeError('fetch failed'); },
        () => { throw new DOMException('x', 'TimeoutError'); }];
    for (const f of fallas) {
        llamadas = []; logs = []; responder = f;
        const n = dni();
        assert.deepEqual(await buscarContribuyente(n), { tipo: 'no-disponible' });
        assert.equal(llamadas.length, 3);
        assert.ok(!logs.join().includes(n));
        responder = json(200, ficha());
        assert.equal((await buscarContribuyente(n)).tipo, 'encontrado');
    }
});

test('la segunda consulta en 24 horas sale de la cache; despues vuelve a la API', async () => {
    responder = json(200, ficha());
    const n = dni();
    await buscarContribuyente(n);
    const ahora = Date.now();
    mock.method(Date, 'now', () => ahora + 23 * 3600 * 1000);
    await buscarContribuyente(n);
    assert.equal(llamadas.length, 1);
    mock.method(Date, 'now', () => ahora + 25 * 3600 * 1000);
    await buscarContribuyente(n);
    assert.equal(llamadas.length, 2);
});

test('sin configurar no llama a la API', async () => {
    delete process.env.CONSULTA_RUC_API_KEY;
    assert.deepEqual(await buscarContribuyente(dni()), { tipo: 'no-disponible' });
    assert.equal(llamadas.length, 0);
});

test('la direccion omite null y guiones', () => {
    assert.equal(armarDireccion({ ...sinDireccion, tipoVia: 'AV.', nombreVia: 'LOS EJEMPLOS', numero: '123', interior: '-', lote: '----', codigoZona: 'URB.', tipoZona: 'LAS PRUEBAS' }),
        'AV. LOS EJEMPLOS NRO. 123 URB. LAS PRUEBAS');
    assert.equal(armarDireccion(sinDireccion), '');
});

test('una falla del servicio no se muestra como inexistente', () => {
    assert.equal(mensajeSinDatos('no-encontrado', '00000001'), 'No encontramos un RUC para este DNI');
    assert.match(mensajeSinDatos('no-disponible', '00000001'), /no está disponible/);
});
