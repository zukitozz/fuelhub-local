import { NextResponse } from 'next/server';
import { obtienePagosYape } from '@/actions/pagos-yape';

export const dynamic = 'force-dynamic';

// La barra lateral consulta por aqui y no con la server action: Next descarta las acciones en curso
// al cambiar de pantalla (la consulta quedaba colgada) y las ejecuta en fila con las de la venta.
// obtienePagosYape valida la sesion y devuelve solo los Yapes de la caja de su isla.
export async function GET() {
    try {
        return NextResponse.json(await obtienePagosYape(), { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
        console.error('[pagos-yape] no se pudo leer los pagos', error);
        return NextResponse.json({ message: 'No se pudieron leer los pagos' }, { status: 500 });
    }
}
