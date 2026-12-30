'use server';
import sql from 'mssql';
import { auth } from '@/auth.config';
import { IPagoYape, IRespuestaPagosYape, IYapeRecibido } from '@/interfaces';
import { cajaDeIsla } from '@/utils/caja-isla';
import { executeQuery } from '@/utils/db';
import { toLocaleStorage } from '@/utils/formats';
import { consultarCobroPayHub, crearCobroPayHub, ICajaPayHub, ICobroPayHub, listarYapesDetectados, payhubActivo } from '@/utils/payhub';

const BD = () => process.env.DB_DATABASE_AUXILIAR || '';
const redondear = (n: number) => Math.round(n * 100) / 100;
const recortar = (texto: string) => texto.slice(0, 300);
// Cuanto tiempo se devuelve un pago ya resuelto a la barra lateral (los pendientes se muestran siempre)
const HORAS_VISIBLE = 12;

const COLUMNAS = `id, ComprobanteId, UsuarioId, IslaId, numeracion, monto, monto_a_cobrar, cobro_id, pago_id, estado,
    expira_en, conciliado_en, pagador, codigo_operacion, pagado_en, error, fecha_creacion,
    DATEDIFF(second, ISNULL(fecha_actualizacion, fecha_creacion), SYSDATETIME()) AS segundos_desde_cambio`;

// PayHub envia las fechas en UTC y la base guarda hora de Lima
const horaLima = (fecha?: string): string | null =>
    fecha && !Number.isNaN(new Date(fecha).getTime()) ? toLocaleStorage(fecha) : null;

const aplicarCobro = async (id: number, cobro: ICobroPayHub) => {
    await executeQuery(BD(), `
        UPDATE PagosYape SET estado = @estado, monto_a_cobrar = @aCobrar, pago_id = @pagoId,
               expira_en = ISNULL(CONVERT(datetime2(0), @expira, 120), expira_en),
               conciliado_en = CONVERT(datetime2(0), @conciliado, 120),
               pagador = @pagador, codigo_operacion = @operacion, pagado_en = CONVERT(datetime2(0), @pagado, 120),
               error = NULL, fecha_actualizacion = SYSDATETIME()
        WHERE id = @id`, [
        { name: 'id', value: id, type: sql.Int },
        { name: 'estado', value: cobro.estado, type: sql.NVarChar },
        { name: 'aCobrar', value: Number(cobro.montoACobrar), type: sql.Float },
        { name: 'pagoId', value: cobro.pagoId ?? null, type: sql.NVarChar },
        { name: 'expira', value: horaLima(cobro.expiraEn), type: sql.NVarChar },
        { name: 'conciliado', value: horaLima(cobro.conciliadoEn), type: sql.NVarChar },
        { name: 'pagador', value: cobro.pago?.pagador?.slice(0, 80) ?? null, type: sql.NVarChar },
        { name: 'operacion', value: cobro.pago?.codigoOperacion?.slice(0, 40) ?? null, type: sql.NVarChar },
        { name: 'pagado', value: horaLima(cobro.pago?.detectadoEn), type: sql.NVarChar },
    ]);
};

const marcarError = async (id: number, motivo: string) => {
    await executeQuery(BD(), `UPDATE PagosYape SET estado = 'ERROR', error = @error, fecha_actualizacion = SYSDATETIME() WHERE id = @id`, [
        { name: 'id', value: id, type: sql.Int },
        { name: 'error', value: recortar(motivo), type: sql.NVarChar },
    ]);
};

interface IBoletaYape {
    comprobanteId: number;
    usuarioId: number;
    islaId: number | null;
    numeracion: string;
    monto: number;
}

// Nunca lanza error: corre en segundo plano, despues de responderle a la pantalla de venta
const crearCobroDeBoleta = async (id: number, caja: ICajaPayHub, boleta: IBoletaYape, monto: number): Promise<void> => {
    try {
        const cobro = await crearCobroPayHub({
            caja,
            referencia: boleta.numeracion,
            monto,
            metadata: { comprobanteId: boleta.comprobanteId, usuarioId: boleta.usuarioId, isla: boleta.islaId },
        });
        await executeQuery(BD(), `UPDATE PagosYape SET cobro_id = @cobro WHERE id = @id`, [
            { name: 'id', value: id, type: sql.Int },
            { name: 'cobro', value: cobro.cobroId, type: sql.NVarChar },
        ]);
        await aplicarCobro(id, cobro);
    } catch (error) {
        await marcarError(id, error instanceof Error ? error.message : 'No se pudo crear el cobro en PayHub')
            .catch(e => console.error('[pagos-yape] no se pudo guardar el error del cobro de', boleta.numeracion, e));
    }
};

// Se llama al boletear con Yape. Nunca debe romper la venta: si PayHub no responde, el pago queda en
// la barra lateral como ERROR para reintentarlo (el comprobante ya esta emitido).
export async function registrarCobroYape(boleta: IBoletaYape): Promise<void> {
    if (!payhubActivo()) return;
    const monto = redondear(boleta.monto);
    if (!(monto > 0)) return;
    try {
        // Isla sin caja de PayHub: el Yape se maneja como siempre, sin cobro que confirmar
        const caja = await cajaDeIsla(boleta.islaId);
        if (!caja) return;
        // Una fila por comprobante (indice unico): evita cobros dobles si el guardado se repite
        const existente = await executeQuery<{ id: number }[]>(BD(), `SELECT id FROM PagosYape WHERE ComprobanteId = @c`, [
            { name: 'c', value: boleta.comprobanteId, type: sql.Int },
        ]);
        if (existente.length > 0) return;
        const insertado = await executeQuery<{ id: number }[]>(BD(), `
            INSERT INTO PagosYape (ComprobanteId, UsuarioId, IslaId, numeracion, monto, estado)
            OUTPUT INSERTED.id
            VALUES (@c, @u, @i, @n, @m, 'ERROR')`, [
            { name: 'c', value: boleta.comprobanteId, type: sql.Int },
            { name: 'u', value: boleta.usuarioId, type: sql.Int },
            { name: 'i', value: boleta.islaId, type: sql.Int },
            { name: 'n', value: boleta.numeracion, type: sql.NVarChar },
            { name: 'm', value: monto, type: sql.Float },
        ]);
        const id = insertado[0].id;
        // Sin await: la venta ya esta emitida y no debe esperar a PayHub (sin respuesta tarda hasta 24 segundos)
        void crearCobroDeBoleta(id, caja, boleta, monto);
    } catch (error) {
        console.error('[pagos-yape] no se pudo registrar el cobro de', boleta.numeracion, error);
    }
}

// Para la barra lateral, solo de la isla de la sesion: todos los Yapes que llegan a su caja (si PayHub los
// entrega) y los cobros del usuario: pendientes (siempre) y resueltos de las ultimas horas. Los pendientes se
// consultan a PayHub en cada llamada, asi que la pantalla se actualiza sola con su refresco.
export async function obtienePagosYape(): Promise<IRespuestaPagosYape> {
    if (!payhubActivo()) return { activo: false, recibidos: null, pagos: [] };
    const session = await auth();
    const usuarioId = Number(session?.user?.id || 0);
    const islaId = Number(session?.user?.islaId || 0);
    const caja = usuarioId ? await cajaDeIsla(islaId) : null;
    if (!caja) return { activo: false, recibidos: null, pagos: [] };

    const consultar = () => executeQuery<IPagoYape[]>(BD(), `
        SELECT ${COLUMNAS} FROM PagosYape
        WHERE UsuarioId = @u AND IslaId = @i AND (estado IN ('PENDIENTE','ERROR') OR fecha_creacion >= DATEADD(hour, -${HORAS_VISIBLE}, SYSDATETIME()))
        ORDER BY id DESC`, [
            { name: 'u', value: usuarioId, type: sql.Int },
            { name: 'i', value: islaId, type: sql.Int },
        ]);

    const consultaYapes = listarYapesDetectados(caja);
    let pagos = await consultar();
    const pendientes = pagos.filter(p => p.estado === 'PENDIENTE' && p.cobro_id);
    if (pendientes.length > 0) {
        await Promise.all(pendientes.map(async p => {
            try {
                await aplicarCobro(p.id, await consultarCobroPayHub(p.cobro_id as string));
            } catch (error) {
                // Sin respuesta de PayHub no se cambia el estado: se vuelve a intentar en el siguiente refresco
                console.error('[pagos-yape] consulta fallida', p.cobro_id, error instanceof Error ? error.message : error);
            }
        }));
        pagos = await consultar();
    }
    const detectados = await consultaYapes;
    if (!detectados) return { activo: true, recibidos: null, pagos };
    const cobrosPropios = new Set(pagos.map(p => p.cobro_id));
    const segundosDesde = (fecha: string) => Math.max(0, Math.round((detectados.ahora - Date.parse(fecha)) / 1000));
    const recibidos = detectados.yapes.map((y): IYapeRecibido => ({
        pagoId: y.pagoId,
        monto: Number(y.monto),
        pagador: y.pagador ?? null,
        codigo_seguridad: y.codigoSeguridad || null,
        hora: (horaLima(y.detectadoEn) ?? '').slice(11),
        estado: y.estado,
        venta: y.venta?.referenciaExterna ?? null,
        propio: !!y.venta && cobrosPropios.has(y.venta.cobroId),
        segundos_desde_llegada: segundosDesde(y.recibidoEn),
        segundos_desde_venta: y.venta?.conciliadoEn ? segundosDesde(y.venta.conciliadoEn) : null,
    }));
    return { activo: true, recibidos, pagos };
}

// Crea un cobro nuevo para un pago que fallo o expiro (el cobro anterior queda sin efecto)
export async function reintentarCobroYape(id: number): Promise<{ status: boolean; message: string }> {
    if (!payhubActivo()) return { status: false, message: 'PayHub no está activo' };
    const session = await auth();
    const usuarioId = Number(session?.user?.id || 0);
    if (!usuarioId) return { status: false, message: 'Sesión no válida' };
    try {
        const filas = await executeQuery<IPagoYape[]>(BD(),
            `SELECT ${COLUMNAS} FROM PagosYape WHERE id = @id AND UsuarioId = @u`, [
                { name: 'id', value: id, type: sql.Int },
                { name: 'u', value: usuarioId, type: sql.Int },
            ]);
        const pago = filas[0];
        if (!pago) return { status: false, message: 'No se encontró el pago' };
        if (pago.estado !== 'ERROR' && pago.estado !== 'EXPIRADO') {
            return { status: false, message: 'Solo se puede reintentar un pago con error o expirado' };
        }
        // La caja de la isla donde se hizo la venta, no la de la pantalla que reintenta
        const caja = await cajaDeIsla(pago.IslaId);
        if (!caja) return { status: false, message: 'La isla de esta venta no tiene caja de PayHub' };
        const cobro = await crearCobroPayHub({
            caja,
            referencia: pago.numeracion,
            monto: Number(pago.monto),
            metadata: { comprobanteId: pago.ComprobanteId, usuarioId, reintento: true },
        });
        await executeQuery(BD(), `UPDATE PagosYape SET cobro_id = @cobro WHERE id = @id`, [
            { name: 'id', value: id, type: sql.Int },
            { name: 'cobro', value: cobro.cobroId, type: sql.NVarChar },
        ]);
        await aplicarCobro(id, cobro);
        return { status: true, message: `Cobro creado: pide S/ ${Number(cobro.montoACobrar).toFixed(2)} por Yape` };
    } catch (error) {
        const detalle = error instanceof Error ? error.message : 'No se pudo crear el cobro';
        return { status: false, message: detalle };
    }
}
