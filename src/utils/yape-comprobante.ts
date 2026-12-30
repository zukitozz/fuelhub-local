import sql from 'mssql';
import { cajaDeIsla } from './caja-isla';
import { executeQuery } from './db';
import { toLocaleStorage } from './formats';
import { buscarYapeDetectado, payhubActivo } from './payhub';

// PayHub envia las fechas en UTC y la base guarda hora de Lima
export const horaLima = (fecha?: string): string | null =>
    fecha && !Number.isNaN(new Date(fecha).getTime()) ? toLocaleStorage(fecha) : null;

// La venta no crea cobros en PayHub: el grifero elige, al emitir, cual de los Yapes recibidos es el de esa venta.
// Esa eleccion se guarda en PagosYape: una fila por comprobante, y un Yape sirve para un solo comprobante.
interface IVentaYape {
    pagoId: string;
    comprobanteId: number;
    usuarioId: number;
    islaId: number | null;
    numeracion: string;
    monto: number;
}

// Se llama con el comprobante ya emitido: nunca lanza error. Devuelve el motivo si no se pudo asociar, o null.
export async function asociarYape(venta: IVentaYape): Promise<string | null> {
    try {
        const caja = payhubActivo() ? await cajaDeIsla(venta.islaId) : null;
        const yape = caja && await buscarYapeDetectado(caja, venta.pagoId);
        if (!yape) return 'no se encontró el Yape en la caja de la isla';
        if (Math.abs(Number(yape.monto) - venta.monto) > 0.001) return 'el monto del Yape no es igual al de la venta';
        if (yape.venta) return `el Yape ya es de ${yape.venta.referenciaExterna}`;
        // El bloqueo evita que dos ventas simultaneas tomen el mismo Yape
        const insertado = await executeQuery<{ id: number }[]>(process.env.DB_DATABASE_AUXILIAR || '', `
            INSERT INTO PagosYape (ComprobanteId, UsuarioId, IslaId, numeracion, monto, estado, pago_id, conciliado_en, pagador, pagado_en)
            OUTPUT INSERTED.id
            SELECT @c, @u, @i, @n, @m, 'CONCILIADO', @p, SYSDATETIME(), @pagador, CONVERT(datetime2(0), @pagado, 120)
            WHERE NOT EXISTS (SELECT 1 FROM PagosYape WITH (UPDLOCK, HOLDLOCK) WHERE pago_id = @p OR ComprobanteId = @c)`, [
            { name: 'c', value: venta.comprobanteId, type: sql.Int },
            { name: 'u', value: venta.usuarioId, type: sql.Int },
            { name: 'i', value: venta.islaId, type: sql.Int },
            { name: 'n', value: venta.numeracion, type: sql.NVarChar },
            { name: 'm', value: venta.monto, type: sql.Float },
            { name: 'p', value: yape.pagoId, type: sql.NVarChar },
            { name: 'pagador', value: yape.pagador?.slice(0, 80) ?? null, type: sql.NVarChar },
            { name: 'pagado', value: horaLima(yape.detectadoEn), type: sql.NVarChar },
        ]);
        return insertado.length > 0 ? null : 'el Yape ya se usó en otro comprobante';
    } catch (error) {
        console.error('[pagos-yape] no se pudo asociar el Yape a', venta.numeracion, error);
        return 'ocurrió un error al guardarlo';
    }
}
