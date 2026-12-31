import assert from 'node:assert/strict';
import { test } from 'node:test';
import { guardarTiposPermitidos, leerTiposPermitidos, mensajeTipoNoPermitido, tipoPermitido, tipoPorDocumento, tiposSegunDocumento } from '../src/utils/tipos-comprobante-cliente.ts';

const RUC = '20123456789', DNI = '12345678', TODOS = ['03', '01', '50', '51'];

test('sin configuracion no hay limite', () => {
    for (const vacio of [null, undefined, '', ' ', '99']) assert.equal(leerTiposPermitidos(vacio), null);
    assert.equal(tipoPermitido(null, '01'), true);
});

test('un cliente solo con nota de despacho no admite factura', () => {
    const permitidos = leerTiposPermitidos(guardarTiposPermitidos(['50'], RUC));
    assert.deepEqual(permitidos, ['50']);
    assert.equal(tipoPermitido(permitidos, '50'), true);
    assert.equal(tipoPermitido(permitidos, '01'), false);
    assert.match(mensajeTipoNoPermitido(permitidos), /Nota despacho/);
});

test('la nota de credito nunca se limita', () => assert.equal(tipoPermitido(['50'], '07'), true));

test('todos marcados se guarda sin limite y ninguno se distingue para rechazarlo', () => {
    assert.equal(guardarTiposPermitidos(TODOS, RUC), null);
    assert.equal(guardarTiposPermitidos(TODOS, DNI), null);
    assert.equal(guardarTiposPermitidos(['01', '50'], RUC), null);
    assert.equal(guardarTiposPermitidos(null, RUC), null);
    assert.equal(guardarTiposPermitidos([], RUC), '');
    // Boleta no corresponde a un RUC: dejaria al cliente sin ningun documento
    assert.equal(guardarTiposPermitidos(['03'], RUC), '');
});

test('tipos segun el documento', () => {
    assert.deepEqual(tiposSegunDocumento(RUC), ['01', '50']);
    assert.deepEqual(tiposSegunDocumento(DNI), ['03', '51']);
    assert.deepEqual(tiposSegunDocumento('201'), TODOS);
});

test('el tipo sigue al documento salvo nota de despacho o serafin elegidos a mano', () => {
    assert.equal(tipoPorDocumento(RUC, '03'), '01');
    assert.equal(tipoPorDocumento(DNI, ''), '03');
    assert.equal(tipoPorDocumento('0', '01'), '03');
    assert.equal(tipoPorDocumento('123', '01'), '');
    assert.equal(tipoPorDocumento(RUC, '50'), '50');
    assert.equal(tipoPorDocumento('', '01'), '01');
});
