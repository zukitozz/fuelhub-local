import { IRespuestaPagosYape } from '@/interfaces';

// La barra y la pantalla de emision comparten esta consulta: con la misma clave, SWR lee una sola vez para las dos
export const URL_YAPES = '/api/pagos-yape';

const REFRESCO_MS = 3000;
// Con limite de tiempo: una consulta colgada detendria el refresco
const ESPERA_MAXIMA_MS = 15000;

export const CONSULTA_YAPES = {
    leer: async (url: string): Promise<IRespuestaPagosYape> => {
        const respuesta = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(ESPERA_MAXIMA_MS) });
        if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`);
        return await respuesta.json();
    },
    opciones: {
        // Isla sin PayHub: no hace falta seguir preguntando
        refreshInterval: (ultima?: IRespuestaPagosYape) => ultima?.activo === false ? 0 : REFRESCO_MS,
        refreshWhenHidden: true,
    },
};
