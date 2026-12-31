"use server";

import sql from 'mssql';
import { auth } from '@/auth.config';
import { Constants } from '@/utils/constants';
import { executeQuery, tiposPermitidosDeCliente } from '@/utils/db';
import { mensajeTipoNoPermitido, tipoPermitido } from '@/utils/tipos-comprobante-cliente';
import { INotaDespachoEdicion, IRespuestaCorreccion } from '@/interfaces';

const db = () => process.env.DB_DATABASE_AUXILIAR || "";

// El administrador edita una nota de despacho PENDIENTE de facturar: la pasa a otro cliente (RUC) y/o cambia la placa.
// No cambia el tipo de comprobante (una nota de despacho no puede volverse boleta o factura) ni sus montos o productos.
// Una nota de despacho es un documento interno (no va a SUNAT), por eso se edita en el sitio, sin nota de credito.
// Una nota ya facturada (consolidada en una factura) no se toca: la factura ya salio con ese cliente y esa placa.
// La nota solo se reasigna: los datos del cliente destino se leen o crean igual que al emitir la nota (spReceptorCrear),
// y los demas comprobantes del cliente original no cambian.
export async function editarNotaDespacho(input: INotaDespachoEdicion): Promise<IRespuestaCorreccion> {
    const session = await auth();
    if (session?.user?.rol !== Constants.ROL.ADMIN_ROLE) {
        return { status: false, message: 'Solo un administrador puede modificar notas de despacho' };
    }

    const id = Number(input.id);
    if (!Number.isInteger(id) || id <= 0) return { status: false, message: 'Nota de despacho no válida' };
    const numero = (input.numero_documento || '').trim();
    if (!/^\d{11}$/.test(numero)) return { status: false, message: 'La nota de despacho se emite solo con RUC (11 dígitos)' };
    const razon = (input.razon_social || '').trim();
    if (!razon || razon === '0') return { status: false, message: 'Ingresa la razón social' };
    const direccion = (input.direccion || '').trim().slice(0, 250);
    const placa = (input.placa || '').trim().toUpperCase().slice(0, 10);

    try {
        const filas = await executeQuery<{ tipo_comprobante: string; estado_nota_despacho: boolean | null; numeracion_comprobante: string; ReceptorId: number; placa: string | null; documento: string | null }[]>(
            db(),
            `SELECT c.tipo_comprobante, c.estado_nota_despacho, c.numeracion_comprobante, c.ReceptorId, c.placa, r.numero_documento AS documento
             FROM Comprobantes c LEFT JOIN Receptores r ON r.id = c.ReceptorId WHERE c.id = @id`,
            [{ name: 'id', value: id, type: sql.Int }]);
        const nota = filas?.[0];
        if (!nota) return { status: false, message: 'La nota de despacho no existe' };
        if (nota.tipo_comprobante !== Constants.TIPO_COMPROBANTE.NOTA_DESPACHO) {
            return { status: false, message: 'Solo se pueden modificar notas de despacho' };
        }
        if (nota.estado_nota_despacho !== null) {
            return { status: false, message: 'Esta nota de despacho ya fue facturada y no se puede modificar' };
        }

        // Al pasarla a otro cliente, ese cliente debe admitir notas de despacho (cambiar solo la placa siempre se puede)
        if (numero !== (nota.documento || '').trim()) {
            const permitidos = await tiposPermitidosDeCliente(numero);
            if (permitidos && !tipoPermitido(permitidos, Constants.TIPO_COMPROBANTE.NOTA_DESPACHO)) {
                return { status: false, message: mensajeTipoNoPermitido(permitidos) };
            }
        }

        // Todo en una sola transaccion: el cliente destino (se crea si no existe, como al emitir la nota), la reasignacion y la placa.
        // La condicion estado_nota_despacho IS NULL se repite en el UPDATE por si la nota se factura mientras se edita.
        const resultado = await executeQuery<{ ok: number; receptorId: number | null }[]>(
            db(),
            `SET XACT_ABORT ON;
             BEGIN TRAN;
             DECLARE @receptorId INT;
             EXEC dbo.spReceptorCrear @numero = @numero, @razon = @razon, @direccion = @direccion, @correo = @correo,
                  @placa = @placa, @usuario = @usuario, @resultado = @receptorId OUTPUT;
             UPDATE Receptores SET direccion = @direccion WHERE id = @receptorId AND @direccion <> '' AND ISNULL(direccion, '') <> @direccion;
             UPDATE Receptores SET estado = 1 WHERE id = @receptorId AND estado = 0;
             UPDATE Comprobantes SET ReceptorId = @receptorId, placa = NULLIF(@placa, '')
              WHERE id = @id AND tipo_comprobante = '50' AND estado_nota_despacho IS NULL;
             IF @@ROWCOUNT = 0
             BEGIN
                 ROLLBACK TRAN;
                 SELECT 0 AS ok, CAST(NULL AS INT) AS receptorId;
                 RETURN;
             END
             UPDATE Items SET placa = NULLIF(@placa, '') WHERE ComprobanteId = @id;
             COMMIT TRAN;
             SELECT 1 AS ok, @receptorId AS receptorId;`,
            [
                { name: 'id', value: id, type: sql.Int },
                { name: 'numero', value: numero, type: sql.NVarChar },
                { name: 'razon', value: razon.slice(0, 250), type: sql.NVarChar },
                { name: 'direccion', value: direccion, type: sql.NVarChar },
                { name: 'correo', value: null, type: sql.NVarChar },
                { name: 'placa', value: placa, type: sql.NVarChar },
                { name: 'usuario', value: Number(session.user.id), type: sql.Int },
            ]);
        if (!resultado?.[0]?.ok) {
            return { status: false, message: 'La nota de despacho cambió mientras se editaba (ya fue facturada). Actualiza la lista.' };
        }
        // Rastro de quien cambio que (no hay tabla de auditoria para esto)
        console.log('[nota-despacho-editada]', JSON.stringify({
            nota: nota.numeracion_comprobante, id, adminId: Number(session.user.id),
            receptorAntes: nota.ReceptorId, receptorDespues: resultado[0].receptorId,
            placaAntes: nota.placa, placaDespues: placa || null, cuando: new Date().toISOString(),
        }));
        return { status: true, message: `Nota de despacho ${nota.numeracion_comprobante} actualizada` };
    } catch (error) {
        console.error('Error editarNotaDespacho:', error);
        const detalle = error instanceof Error ? error.message : JSON.stringify(error);
        return { status: false, message: `No se pudo modificar la nota de despacho | ${detalle}` };
    }
}
