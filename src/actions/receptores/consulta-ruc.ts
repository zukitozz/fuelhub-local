'use server';
import { auth } from '@/auth.config';
import { buscarContribuyente } from '@/utils/consulta-ruc';
import type { ResultadoConsulta } from '@/utils/contribuyente';

// Consulta un RUC (11 digitos) o DNI (8 digitos) en el padron de SUNAT. Pide sesion porque una accion del servidor
// se puede invocar desde fuera de la pantalla, y cada consulta gasta el limite mensual y devuelve datos personales.
export async function consultarContribuyente(rucODni: string): Promise<ResultadoConsulta> {
    const session = await auth();
    if (!session?.user) return { tipo: 'no-disponible' };
    return buscarContribuyente(rucODni);
}
