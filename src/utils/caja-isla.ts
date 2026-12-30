import sql from 'mssql';
import { executeQuery } from './db';
import { ICajaPayHub, leerCodigoCaja } from './payhub';

// Caja de PayHub de la isla (Islas.codigo_payhub). La isla sale de la IP de la PC al iniciar sesion.
// null = la isla no cobra con PayHub. Nunca lanza error: se consulta al armar cada pantalla.
export async function cajaDeIsla(islaId: number | null | undefined): Promise<ICajaPayHub | null> {
    if (!islaId) return null;
    try {
        const filas = await executeQuery<{ codigo_payhub: string | null }[]>(process.env.DB_DATABASE_AUXILIAR || '',
            `SELECT codigo_payhub FROM Islas WHERE id = @id`, [{ name: 'id', value: islaId, type: sql.Int }]);
        const codigo = filas[0]?.codigo_payhub;
        const caja = leerCodigoCaja(codigo);
        if (codigo?.trim() && !caja) console.error(`[payhub] codigo_payhub no valido en la isla ${islaId}: debe ser RUC-punto de venta`);
        return caja;
    } catch (error) {
        console.error('[payhub] no se pudo leer la caja de la isla', islaId, error instanceof Error ? error.message : error);
        return null;
    }
}
