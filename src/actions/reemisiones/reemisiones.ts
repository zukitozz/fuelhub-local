"use server";

import sql from 'mssql';
import { auth } from '@/auth.config';
import { Constants } from '@/utils/constants';
import { toLocaleStorage } from '@/utils/formats';
import { executeQuery, saveBillingTransaction } from '@/utils/db';
import { generarPdfAlEmitir } from '@/utils/pdf-buzon';
import { getHistoricoById } from '@/actions/historicos/get-historicos';
import { IComprobanteAdmin, IReemisionPrevia, IRespuestaReemision, MotivoReemision, MOTIVOS_REEMISION } from '@/interfaces';

// Reemision de facturas que SUNAT no acepto (rechazadas por "Presentacion fuera de fecha" o nunca enviadas
// dentro del plazo de 3 dias). Para SUNAT esas facturas no existen: no se anulan ni se dan de baja. Se emite
// una factura nueva con los mismos datos y la fecha de hoy, con la serie del administrador, y la original
// queda marcada y enlazada con la nueva en la tabla Reemisiones (docs/sql/reemisiones.sql).

const db = () => process.env.DB_DATABASE_AUXILIAR || "";
const esAdmin = (rol?: string) => rol === Constants.ROL.ADMIN_ROLE;

// SUNAT recibe facturas hasta 3 dias despues de la emision: antes de eso todavia se pueden enviar
const DIAS_PLAZO_SUNAT = 3;
const MAX_POR_LOTE = 500;

const motivoValido = (m: string): m is MotivoReemision => m in MOTIVOS_REEMISION;
const conValor = (v?: string | null) => !!v && v !== 'null' && v.trim() !== '';

// Texto que queda en errors de la original. El reporte mensual no depende de el (usa la tabla Reemisiones),
// pero sirve para verla de un vistazo en el historico y para que nadie la vuelva a enviar.
// Empieza con DESCRIPCION_FILTRO_CLIENTE porque el cliente filtra sus facturas erroneas en Excel con esa descripcion:
// es solo una referencia, el motivo real va a continuacion.
const DESCRIPCION_FILTRO_CLIENTE = 'Usuario o contraseña incorrectos';
const marcaOriginal = (motivo: MotivoReemision, nuevo: string) =>
    `${DESCRIPCION_FILTRO_CLIENTE} | ${motivo === 'RECHAZADA_FUERA_DE_FECHA' ? 'RECHAZADO SUNAT: Presentacion fuera de fecha' : 'NO ENVIADA A SUNAT EN PLAZO'} | reemitida en ${nuevo}`;

const normalizaNumeraciones = (texto: string): string[] => {
    const vistas = new Set<string>();
    return (texto || '')
        .split(/[\s,;]+/)
        .map(n => n.trim().toUpperCase())
        .filter(n => /^F[A-Z0-9]{3}-\d{1,8}$/.test(n))
        .filter(n => (vistas.has(n) ? false : (vistas.add(n), true)));
};

interface IFilaOriginal {
    id: number;
    numeracion_comprobante: string;
    tipo_comprobante: string;
    fecha_emision: string;
    dias: number;
    numero_documento: string;
    razon_social: string;
    total: number;
    enviado: boolean;
    errors: string | null;
    url: string | null;
    notas_credito: number;
    reemision_estado: 'PENDIENTE' | 'EMITIDA' | null;
    nuevo_numeracion: string | null;
    es_reemplazo: number;
}

async function leerOriginales(numeraciones: string[]): Promise<IFilaOriginal[]> {
    if (numeraciones.length === 0) return [];
    const parametros = numeraciones.map((n, i) => ({ name: `n${i}`, value: n, type: sql.NVarChar }));
    const marcadores = numeraciones.map((_, i) => `@n${i}`).join(', ');
    return await executeQuery<IFilaOriginal[]>(db(),
        `SELECT c.id, c.numeracion_comprobante, c.tipo_comprobante,
                CONVERT(varchar(10), c.fecha_emision, 120) AS fecha_emision,
                DATEDIFF(day, c.fecha_emision, CAST(DATEADD(hour, -5, GETUTCDATE()) AS date)) AS dias,
                r.numero_documento, r.razon_social, TRY_CONVERT(decimal(18,2), c.total) AS total,
                c.enviado, c.errors, c.url,
                (SELECT COUNT(*) FROM Comprobantes nc WHERE nc.tipo_comprobante = '07' AND nc.numeracion_documento_afectado = c.numeracion_comprobante) AS notas_credito,
                re.estado AS reemision_estado, re.nuevo_numeracion,
                (SELECT COUNT(*) FROM Reemisiones x WHERE x.nuevo_id = c.id) AS es_reemplazo
         FROM Comprobantes c
         LEFT JOIN Receptores r ON r.id = c.ReceptorId
         LEFT JOIN Reemisiones re ON re.ComprobanteId = c.id
         WHERE c.numeracion_comprobante IN (${marcadores}) AND c.tipo_comprobante IN ('01', '03', '07')
         ORDER BY c.id`, parametros);
}

function evaluar(numeracion: string, filas: IFilaOriginal[]): IReemisionPrevia {
    const base: IReemisionPrevia = {
        numeracion, ComprobanteId: null, fecha_emision: null, numero_documento: null, razon_social: null, total: null,
        enviado: null, errors: null, url: null, reemision_estado: null, nuevo_numeracion: null,
        elegible: false, motivo_bloqueo: null, aviso: null,
    };
    const propias = filas.filter(f => f.numeracion_comprobante === numeracion);
    if (propias.length === 0) return { ...base, motivo_bloqueo: 'No existe en esta estación' };
    if (propias.length > 1) return { ...base, motivo_bloqueo: 'Hay más de un comprobante con esta numeración: revisar a mano' };
    const c = propias[0];
    const fila: IReemisionPrevia = {
        ...base, ComprobanteId: c.id, fecha_emision: c.fecha_emision, numero_documento: c.numero_documento,
        razon_social: c.razon_social, total: Number(c.total), enviado: !!c.enviado, errors: c.errors, url: c.url,
        reemision_estado: c.reemision_estado, nuevo_numeracion: c.nuevo_numeracion,
    };
    const no = (motivo: string): IReemisionPrevia => ({ ...fila, elegible: false, motivo_bloqueo: motivo });
    if (c.reemision_estado === 'EMITIDA') return no(`Ya fue reemitida en ${c.nuevo_numeracion}`);
    if (c.tipo_comprobante !== Constants.TIPO_COMPROBANTE.FACTURA) return no('Solo se reemiten facturas');
    if (Number(c.es_reemplazo) > 0) return no('Es una factura de reemisión: no se vuelve a reemitir');
    if (Number(c.notas_credito) > 0) return no('Tiene nota de crédito');
    if (Number(c.dias) <= DIAS_PLAZO_SUNAT) return no(`Aún está dentro del plazo de ${DIAS_PLAZO_SUNAT} días de SUNAT: todavía se puede enviar`);
    const aviso = conValor(c.url) ? 'Tiene enlace de SUNAT: confirmar que de verdad no fue aceptada' : null;
    return { ...fila, elegible: true, aviso };
}

// Vista previa: que hay hoy para cada numeracion pegada, y si se puede reemitir. No cambia nada.
export async function previsualizarReemision(texto: string): Promise<{ status: boolean; message: string; filas: IReemisionPrevia[] }> {
    const session = await auth();
    if (!esAdmin(session?.user?.rol)) return { status: false, message: 'Solo un administrador puede reemitir facturas', filas: [] };
    const numeraciones = normalizaNumeraciones(texto);
    if (numeraciones.length === 0) return { status: false, message: 'Pega las numeraciones de las facturas (ej. F003-012677), una por línea', filas: [] };
    if (numeraciones.length > MAX_POR_LOTE) return { status: false, message: `Máximo ${MAX_POR_LOTE} facturas por lote`, filas: [] };
    try {
        const filas = await leerOriginales(numeraciones);
        const previa = numeraciones.map(n => evaluar(n, filas));
        const elegibles = previa.filter(p => p.elegible).length;
        return { status: true, message: `${elegibles} de ${previa.length} se pueden reemitir`, filas: previa };
    } catch (error) {
        console.error('Error previsualizarReemision:', error);
        const detalle = error instanceof Error ? error.message : JSON.stringify(error);
        return { status: false, message: `No se pudo leer las facturas (¿se corrió docs/sql/reemisiones.sql?) | ${detalle}`, filas: [] };
    }
}

// Reemite UNA factura. Pasos, cada uno registrado apenas termina para poder retomar si algo falla:
// 1) fila en Reemisiones (PENDIENTE), 2) factura nueva, 3) marca de la original y estado EMITIDA.
// La original no se toca hasta que la nueva existe.
export async function reemitirFactura(comprobanteId: number, motivo: MotivoReemision, detalle?: string): Promise<IRespuestaReemision> {
    const session = await auth();
    if (!esAdmin(session?.user?.rol)) return { status: false, message: 'Solo un administrador puede reemitir facturas' };
    if (!motivoValido(motivo)) return { status: false, message: 'Motivo no válido' };
    const adminId = Number(session?.user?.id);
    const adminIsla = Number(session?.user?.islaId) || 0;

    try {
        const original = await getHistoricoById(comprobanteId);
        if (!original) return { status: false, message: 'No se encontró la factura original' };
        const numeracion = original.numeracion_comprobante;
        const previa = evaluar(numeracion, (await leerOriginales([numeracion])).filter(f => f.id === comprobanteId));
        if (!previa.elegible) return { status: false, message: `${numeracion}: ${previa.motivo_bloqueo}` };

        // 1) Registro (o se retoma el que quedo PENDIENTE)
        let registro = (await executeQuery<{ id: number; nuevo_id: number | null; nuevo_numeracion: string | null }[]>(db(),
            `SELECT id, nuevo_id, nuevo_numeracion FROM Reemisiones WHERE ComprobanteId = @id`,
            [{ name: 'id', value: comprobanteId, type: sql.Int }]))?.[0];
        if (!registro) {
            const filas = await executeQuery<{ id: number }[]>(db(),
                `INSERT INTO Reemisiones (ComprobanteId, numeracion_original, motivo, detalle, AdministradorId)
                 OUTPUT inserted.id
                 VALUES (@id, @numeracion, @motivo, @detalle, @admin)`,
                [
                    { name: 'id', value: comprobanteId, type: sql.Int },
                    { name: 'numeracion', value: numeracion, type: sql.NVarChar },
                    { name: 'motivo', value: motivo, type: sql.NVarChar },
                    { name: 'detalle', value: (detalle || '').trim().slice(0, 300) || null, type: sql.NVarChar },
                    { name: 'admin', value: adminId, type: sql.Int },
                ]);
            registro = { id: filas[0].id, nuevo_id: null, nuevo_numeracion: null };
        }

        // 2) Factura nueva: copia de la original con la fecha de hoy (sin fecha manual) y la serie del administrador
        let nuevoNumeracion = registro.nuevo_numeracion;
        if (!nuevoNumeracion) {
            const o = original as any;
            const ahora = toLocaleStorage(new Date());
            const nuevo = { ...original } as IComprobanteAdmin;
            nuevo.tipo_comprobante = Constants.TIPO_COMPROBANTE.FACTURA;
            nuevo.Receptor = { ...original.Receptor };
            nuevo.items = (original.items || []).map(item => ({ ...item }));
            // Las columnas de pago se llaman pago_* en la tabla; el modelo usa efectivo/tarjeta/yape
            nuevo.efectivo = Number(o.pago_efectivo) || 0;
            nuevo.tarjeta = Number(o.pago_tarjeta) || 0;
            nuevo.yape = Number(o.pago_yape) || 0;
            nuevo.es_credito = !!original.es_credito;
            const comentario = `Reemplaza a ${numeracion} (no aceptada por SUNAT)`;
            nuevo.comentario = (conValor(original.comentario) ? `${original.comentario} | ${comentario}` : comentario).slice(0, 200);
            nuevo.tipo_nota = null;
            nuevo.tipo_documento_afectado = null;
            nuevo.fecha_documento_afectado = null;
            nuevo.numeracion_documento_afectado = null;
            nuevo.motivo_documento_afectado = null;
            nuevo.fecha_emision = ahora;
            nuevo.fecha_hora = ahora;
            // fecha_abastecimiento se deja vacia como en la nota de credito: el despacho sigue ligado a la original
            nuevo.fecha_abastecimiento = '';
            nuevo.numeracion_comprobante = '';
            nuevo.UsuarioId = adminId;
            nuevo.id_abastecimiento = null;
            nuevo.IslaId = adminIsla;
            nuevo.notas = [];
            // No se imprime sola (serian 162 tickets de golpe): se reimprime desde el historico al entregarla
            nuevo.impresion = 1;
            nuevo.enviado = 0;
            nuevo.estado_nota_despacho = null;
            nuevo.comprobante_nota_despacho = null;
            nuevo.fecha_facturado_nota_despacho = null;
            const bill = await saveBillingTransaction(nuevo, { omitirStock: true, esReemision: true });
            if (bill.id) generarPdfAlEmitir(Number(bill.id), bill.tipo_comprobante);
            nuevoNumeracion = bill.numeracion_comprobante;
            await executeQuery(db(),
                `UPDATE Reemisiones SET nuevo_id = @nuevoId, nuevo_numeracion = @nuevo, fecha_emision = GETDATE() WHERE id = @id`,
                [
                    { name: 'nuevoId', value: Number(bill.id), type: sql.Int },
                    { name: 'nuevo', value: nuevoNumeracion, type: sql.NVarChar },
                    { name: 'id', value: registro.id, type: sql.Int },
                ]);
        }

        // 3) Marca de la original: enviado = 1 para que el programa de envio no la vuelva a mandar y es_credito = 0
        //    para que el credito del cliente no se cuente dos veces (lo consume la nueva)
        await executeQuery(db(),
            `UPDATE Comprobantes SET errors = @marca, enviado = 1, es_credito = 0 WHERE id = @id;
             UPDATE Reemisiones SET estado = 'EMITIDA' WHERE id = @registro;`,
            [
                { name: 'marca', value: marcaOriginal(motivo, nuevoNumeracion), type: sql.NVarChar },
                { name: 'id', value: comprobanteId, type: sql.Int },
                { name: 'registro', value: registro.id, type: sql.Int },
            ]);
        return { status: true, message: `${numeracion} reemitida en ${nuevoNumeracion}`, nuevo_numeracion: nuevoNumeracion };
    } catch (error) {
        console.error('Error reemitirFactura:', error);
        const detalleError = error instanceof Error ? error.message : JSON.stringify(error);
        return { status: false, message: `No se pudo reemitir (puedes volver a intentarlo) | ${detalleError}` };
    }
}
