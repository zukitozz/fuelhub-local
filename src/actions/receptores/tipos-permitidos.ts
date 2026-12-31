'use server';
import { tiposPermitidosDeCliente } from '@/utils/db';

// Para la pantalla: tipos que se le pueden emitir al cliente, o null si no tiene limite. Si no se puede leer tampoco
// frena la venta: el servidor lo vuelve a validar al emitir.
export async function getTiposPermitidos(documento: string): Promise<string[] | null> {
    try {
        return await tiposPermitidosDeCliente(documento);
    } catch (error) {
        console.error('Error getTiposPermitidos:', error);
        return null;
    }
}
