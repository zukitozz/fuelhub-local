import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';

const ISLA_1 = '20123456789-L01-CAJA01';
const ISLA_2 = '20123456789-L01-CAJA02';
const consultas = [];
const cobros = [];
let payhub, servidor;

before(async () => {
    servidor = createServer(async (req, res) => {
        let cuerpo = '';
        for await (const parte of req) cuerpo += parte;
        const url = new URL(req.url, 'http://prueba');
        res.setHeader('Content-Type', 'application/json');
        if (url.pathname === '/token') return res.end(JSON.stringify({ access_token: 'prueba', expires_in: 3600 }));
        if (url.pathname === '/v1/pagos-detectados') {
            const caja = `${url.searchParams.get('ruc')}-${url.searchParams.get('codigoPuntoVenta')}`;
            consultas.push(caja);
            return res.end(JSON.stringify({ pagos: [{ pagoId: `pago-${caja}` }] }));
        }
        cobros.push(JSON.parse(cuerpo));
        return res.end(JSON.stringify({ cobroId: 'c1', estado: 'PENDIENTE' }));
    }).listen(0, '127.0.0.1');
    await new Promise(listo => servidor.once('listening', listo));
    const base = `http://127.0.0.1:${servidor.address().port}`;
    Object.assign(process.env, { PAYHUB_API_URL: base, PAYHUB_TOKEN_URL: `${base}/token`, PAYHUB_CLIENT_ID: 'x', PAYHUB_CLIENT_SECRET: 'x' });
    payhub = await import('../src/utils/payhub.ts');
});
after(() => { servidor.closeAllConnections(); servidor.close(); });

test('el código del celular se separa en RUC y punto de venta', () => {
    assert.deepEqual(payhub.leerCodigoCaja(` ${ISLA_1.toLowerCase()} `), { ruc: '20123456789', puntoVenta: 'L01-CAJA01' });
    for (const malo of [null, undefined, '', 'L01-CAJA01', '2012345678-L01-CAJA01', '20123456789', '20123456789-']) {
        assert.equal(payhub.leerCodigoCaja(malo), null);
    }
});

test('cada isla recibe solo los Yapes de su caja, aunque consulten a la vez', async () => {
    const [uno, dos, unoOtraVez] = await Promise.all([ISLA_1, ISLA_2, ISLA_1].map(c => payhub.listarYapesDetectados(payhub.leerCodigoCaja(c))));
    assert.deepEqual(uno.yapes.map(y => y.pagoId), [`pago-${ISLA_1}`]);
    assert.deepEqual(dos.yapes.map(y => y.pagoId), [`pago-${ISLA_2}`]);
    assert.deepEqual(unoOtraVez.yapes, uno.yapes);
    assert.deepEqual([...consultas].sort(), [ISLA_1, ISLA_2]);
});

test('el cobro de la boleta se crea en la caja de su isla', async () => {
    await payhub.crearCobroPayHub({ caja: payhub.leerCodigoCaja(ISLA_2), referencia: 'B001-1', monto: 5 });
    assert.equal(cobros[0].ruc, '20123456789');
    assert.equal(cobros[0].codigoPuntoVenta, 'L01-CAJA02');
    assert.equal(cobros[0].monto, '5.00');
    // El cobro espera el Yape 10 minutos
    assert.equal(cobros[0].expiraEnSegundos, 600);
});
