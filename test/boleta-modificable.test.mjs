import assert from 'node:assert/strict';
import { test } from 'node:test';
import { permiteCorregir } from '../src/utils/boleta-modificable.ts';

test('boleta recien emitida que se anula sin nota de credito: no espera el envio', () => {
    for (const enviado of [0, false, null, undefined]) {
        assert.equal(permiteCorregir({ enviado, errors: null, anulableSinNotaCredito: true }), true);
    }
});

test('sin enviar y con nota de credito (factura, otro dia o pasada la hora limite): hay que esperar', () => {
    for (const enviado of [0, false, null, undefined]) {
        assert.equal(permiteCorregir({ enviado, errors: null, anulableSinNotaCredito: false }), false);
    }
});

test('ya aceptado: se corrige como siempre', () => {
    for (const anulableSinNotaCredito of [true, false]) {
        for (const errors of [null, '', 'null', undefined]) {
            assert.equal(permiteCorregir({ enviado: 1, errors, anulableSinNotaCredito }), true);
        }
    }
});

test('con un error de envio sigue bloqueado', () => {
    for (const enviado of [0, 1]) {
        assert.equal(permiteCorregir({ enviado, errors: '[2027-01-02 10:00:00] 2335 - rechazado', anulableSinNotaCredito: true }), false);
    }
});
