"use server";
import { executeQuery } from '@/utils/db';
import { toLocaleStorage } from '@/utils/formats';

export interface IDiaSinCerrar {
    dia: string;       // yyyy-mm-dd del dia operativo
    turnos: number;    // cierres de turno de ese dia que aun no entran a un Cierre de dia
    total: number;
}

// Dia operativo: arranca con el TURNO1 a las 10 p. m. del dia calendario anterior
// (T1 22-06, T2 06-14, T3 14-22).
// - "Hoy operativo" = fecha de (ahora + 2 h): desde las 22:00 ya es el dia siguiente.
// - Un turno pertenece al dia de (fecha_inicio + 3 h): un T1 que inicia sesion desde
//   las 21:00 ya cuenta para el dia siguiente, sin confundirse con el T3 (14:00).
// Un cierre de turno pendiente (CierrediaId is null) de un dia operativo anterior
// significa que ese dia no se cerro. Es solo informativo: no bloquea nada.
// "ahora" se manda desde Node en hora de Lima para no depender de la zona del servidor SQL.
export async function obtieneDiasSinCerrar(): Promise<IDiaSinCerrar[]> {
    try {
        const ahora = toLocaleStorage(new Date());
        return await executeQuery<IDiaSinCerrar[]>(
            process.env.DB_DATABASE_AUXILIAR || "",
            `
                select convert(varchar(10), x.dia, 23) as dia, count(*) as turnos, ISNULL(sum(x.total), 0) as total
                from (
                    select cast(dateadd(hour, 3, ISNULL(TRY_CONVERT(datetime, fecha_inicio, 120), TRY_CONVERT(datetime, fecha, 120))) as date) as dia,
                           total
                    from Cierreturnos
                    where CierrediaId is null
                ) x
                where x.dia < cast(dateadd(hour, 2, TRY_CONVERT(datetime, '${ahora}', 120)) as date)
                group by x.dia
                order by x.dia;
            `
        );
    } catch (error) {
        // Una alerta informativa nunca debe tumbar la pantalla de despacho
        console.error("Error obtieneDiasSinCerrar", error);
        return [];
    }
}
