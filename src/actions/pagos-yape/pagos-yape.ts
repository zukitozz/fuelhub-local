'use server';
import { auth } from '@/auth.config';
import { IRespuestaPagosYape, IYapeRecibido } from '@/interfaces';
import { cajaDeIsla } from '@/utils/caja-isla';
import { executeQuery } from '@/utils/db';
import { listarYapesDetectados, payhubActivo } from '@/utils/payhub';
import { horaLima } from '@/utils/yape-comprobante';

// Comprobante al que el grifero asocio cada Yape (ver utils/yape-comprobante)
interface IAsociacion {
    pago_id: string;
    numeracion: string;
    UsuarioId: number;
    segundos: number;
}

// Yapes que llegaron a la caja de la isla de la sesion, con el comprobante al que se asociaron (si ya tienen)
export async function obtienePagosYape(): Promise<IRespuestaPagosYape> {
    if (!payhubActivo()) return { activo: false, recibidos: null };
    const session = await auth();
    const usuarioId = Number(session?.user?.id || 0);
    const caja = usuarioId ? await cajaDeIsla(Number(session?.user?.islaId || 0)) : null;
    if (!caja) return { activo: false, recibidos: null };

    const detectados = await listarYapesDetectados(caja);
    if (!detectados) return { activo: true, recibidos: null };
    // PayHub entrega las ultimas 12 horas: un dia alcanza
    const asociaciones = await executeQuery<IAsociacion[]>(process.env.DB_DATABASE_AUXILIAR || '', `
        SELECT pago_id, numeracion, UsuarioId, DATEDIFF(second, ISNULL(conciliado_en, fecha_creacion), SYSDATETIME()) AS segundos
        FROM PagosYape WHERE pago_id IS NOT NULL AND fecha_creacion >= DATEADD(hour, -24, SYSDATETIME())`);
    const porPago = new Map(asociaciones.map(a => [a.pago_id, a]));
    const segundosDesde = (fecha: string) => Math.max(0, Math.round((detectados.ahora - Date.parse(fecha)) / 1000));
    const recibidos = detectados.yapes.map((y): IYapeRecibido => {
        const asociado = porPago.get(y.pagoId);
        return {
            pagoId: y.pagoId,
            monto: Number(y.monto),
            pagador: y.pagador ?? null,
            codigo_seguridad: y.codigoSeguridad || null,
            hora: (horaLima(y.detectadoEn) ?? '').slice(11),
            estado: y.estado,
            venta: asociado?.numeracion ?? y.venta?.referenciaExterna ?? null,
            propio: asociado?.UsuarioId === usuarioId,
            segundos_desde_llegada: segundosDesde(y.recibidoEn),
            segundos_desde_venta: asociado ? Math.max(0, asociado.segundos) : null,
        };
    });
    return { activo: true, recibidos };
}
