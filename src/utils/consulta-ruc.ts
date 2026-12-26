// Cliente de la API ConsultaRuc (padron reducido de SUNAT). SOLO SERVIDOR: usa la API key. Las pantallas llaman a
// la accion consultarContribuyente (src/actions/receptores/consulta-ruc.ts). No exportar desde utils/index.ts.
// Datos personales: los logs nunca llevan el numero consultado, el nombre ni la URL.
import type { Contribuyente, ResultadoConsulta } from './contribuyente';

const TIEMPO_LIMITE_MS = 5000;
const REINTENTOS = 2;
const ESPERA_BASE_MS = 300;
const HORA_MS = 60 * 60 * 1000;
const CACHE_ENCONTRADO_MS = 24 * HORA_MS;
const CACHE_NO_ENCONTRADO_MS = 10 * 60 * 1000;
const CACHE_MAXIMO = 5000;

const cache = new Map<string, { resultado: ResultadoConsulta; vence: number }>();

export function rucValido(ruc: string): boolean {
    if (!/^\d{11}$/.test(ruc)) return false;
    const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
    const suma = pesos.reduce((s, p, i) => s + p * Number(ruc[i]), 0);
    return (11 - (suma % 11)) % 10 === Number(ruc[10]);
}

const esperar = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

function guardar(numero: string, resultado: ResultadoConsulta, duracion: number): ResultadoConsulta {
    // Map conserva el orden de ingreso: al llenarse sale la entrada mas antigua
    if (cache.size >= CACHE_MAXIMO && !cache.has(numero)) {
        const masAntigua = cache.keys().next().value;
        if (masAntigua !== undefined) cache.delete(masAntigua);
    }
    cache.set(numero, { resultado, vence: Date.now() + duracion });
    return resultado;
}

function leerJson(texto: string): any {
    try { return JSON.parse(texto); } catch { return null; }
}

export async function buscarContribuyente(rucODni: string): Promise<ResultadoConsulta> {
    const numero = String(rucODni ?? '').replace(/\s/g, '');
    if (!/^\d{8}$/.test(numero) && !rucValido(numero)) return { tipo: 'numero-invalido' };

    const guardado = cache.get(numero);
    if (guardado && guardado.vence > Date.now()) return guardado.resultado;

    const url = (process.env.CONSULTA_RUC_URL ?? '').trim().replace(/\/+$/, '');
    const apiKey = (process.env.CONSULTA_RUC_API_KEY ?? '').trim();
    if (!url || !apiKey) {
        console.error('ConsultaRuc: error de configuracion, falta CONSULTA_RUC_URL o CONSULTA_RUC_API_KEY en el .env');
        return { tipo: 'no-disponible' };
    }

    let falla = '';
    for (let intento = 0; intento <= REINTENTOS; intento++) {
        // Espera exponencial con variacion aleatoria antes de cada reintento
        if (intento > 0) await esperar(ESPERA_BASE_MS * 2 ** (intento - 1) * (1 + Math.random()));

        let status: number;
        let cuerpo: any;
        try {
            const respuesta = await fetch(`${url}/ruc/${numero}`, {
                headers: { 'x-api-key': apiKey },
                cache: 'no-store',
                signal: AbortSignal.timeout(TIEMPO_LIMITE_MS),
            });
            status = respuesta.status;
            cuerpo = leerJson(await respuesta.text());
        } catch (error) {
            // Solo el tipo de error: el mensaje podria incluir la URL con el numero
            falla = error instanceof Error && error.name === 'TimeoutError' ? 'tiempo agotado' : 'error de red';
            continue;
        }

        if (status === 200 && cuerpo?.ruc) {
            return guardar(numero, { tipo: 'encontrado', contribuyente: cuerpo as Contribuyente }, CACHE_ENCONTRADO_MS);
        }
        if (status === 404 && cuerpo?.type === 'urn:consulta-ruc:ruc-no-encontrado') {
            return guardar(numero, { tipo: 'no-encontrado' }, CACHE_NO_ENCONTRADO_MS);
        }
        if (status === 400 && cuerpo?.type === 'urn:consulta-ruc:ruc-invalido') return { tipo: 'numero-invalido' };
        if (status === 429 || status >= 500) {
            falla = `HTTP ${status}`;
            continue;
        }
        if (status === 403 && cuerpo?.message === 'Forbidden') {
            console.error('ConsultaRuc: error de configuracion, la API rechazo la clave (403). Revisar CONSULTA_RUC_API_KEY');
        } else {
            console.error(`ConsultaRuc: error de integracion, respuesta inesperada (HTTP ${status}). Revisar CONSULTA_RUC_URL`);
        }
        return { tipo: 'no-disponible' };
    }
    console.error(`ConsultaRuc: servicio no disponible tras ${REINTENTOS + 1} intentos (${falla})`);
    return { tipo: 'no-disponible' };
}
