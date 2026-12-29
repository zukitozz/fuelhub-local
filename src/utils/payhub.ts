// Cliente de PayHub (validacion de pagos Yape). SOLO se usa desde el servidor: las credenciales
// no pueden llegar al navegador. Piloto activable con PAYHUB_ACTIVO=true (por defecto apagado).

export type EstadoCobroPayHub = 'PENDIENTE' | 'CONCILIADO' | 'EXPIRADO' | 'AMBIGUO';

export interface ICobroPayHub {
    cobroId: string;
    estado: EstadoCobroPayHub;
    monto: string;
    montoACobrar: string;
    expiraEn?: string;
    pagoId?: string;
    conciliadoEn?: string;
    // Solo viene al consultar un cobro ya conciliado. PayHub entrega el nombre enmascarado (ej. "Juan P*")
    pago?: { pagador?: string; codigoOperacion?: string; detectadoEn?: string };
}

const TIMEOUT_MS = 6000;
const EXPIRA_EN_SEGUNDOS = 300;

export const payhubActivo = (): boolean => process.env.PAYHUB_ACTIVO === 'true';

const configuracion = () => {
    const api = process.env.PAYHUB_API_URL;
    const tokenUrl = process.env.PAYHUB_TOKEN_URL;
    const clientId = process.env.PAYHUB_CLIENT_ID;
    const clientSecret = process.env.PAYHUB_CLIENT_SECRET;
    const ruc = process.env.PAYHUB_RUC;
    const puntoVenta = process.env.PAYHUB_PUNTO_VENTA;
    if (!api || !tokenUrl || !clientId || !clientSecret || !ruc || !puntoVenta) {
        throw new Error('PayHub no está configurado: faltan variables PAYHUB_* en el servidor');
    }
    return { api: api.replace(/\/+$/, ''), tokenUrl, clientId, clientSecret, ruc, puntoVenta };
};

// El token dura 60 min: se guarda en memoria y se renueva poco antes de vencer o si PayHub lo rechaza
let tokenCache: { valor: string; venceEn: number } | null = null;

const conTimeout = (init: RequestInit = {}): RequestInit => ({ ...init, signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' });

const obtenerToken = async (forzar = false): Promise<string> => {
    if (!forzar && tokenCache && Date.now() < tokenCache.venceEn) return tokenCache.valor;
    const { tokenUrl, clientId, clientSecret } = configuracion();
    const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    const respuesta = await fetch(tokenUrl, conTimeout({
        method: 'POST',
        headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'grant_type=client_credentials&scope=payhub/cobros',
    }));
    if (!respuesta.ok) throw new Error(`PayHub rechazó la autenticación (HTTP ${respuesta.status})`);
    const json = await respuesta.json() as { access_token: string; expires_in?: number };
    const segundos = Number(json.expires_in) || 3600;
    tokenCache = { valor: json.access_token, venceEn: Date.now() + Math.max(60, segundos - 120) * 1000 };
    return tokenCache.valor;
};

// PayHub responde 401 si falta el token y 403 sin `type` si esta vencido. Un 403 con `type`
// (ej. punto-venta-no-autorizado) es un rechazo definitivo: otro token no lo arregla.
const tokenRechazado = async (respuesta: Response): Promise<boolean> => {
    if (respuesta.status === 401) return true;
    if (respuesta.status !== 403) return false;
    const cuerpo = await respuesta.clone().json().catch(() => null) as { type?: string } | null;
    return !cuerpo?.type;
};

// Si el token fue rechazado se pide uno nuevo y se reintenta una sola vez
const llamar = async (ruta: string, init: RequestInit = {}): Promise<Response> => {
    const { api } = configuracion();
    const hacer = async (token: string) => fetch(`${api}${ruta}`, conTimeout({
        ...init,
        headers: { ...(init.headers || {}), Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    }));
    let respuesta = await hacer(await obtenerToken());
    if (await tokenRechazado(respuesta)) respuesta = await hacer(await obtenerToken(true));
    return respuesta;
};

const mensajeError = async (respuesta: Response): Promise<string> => {
    try {
        const cuerpo = await respuesta.json() as { type?: string; title?: string };
        return `PayHub respondió ${respuesta.status}${cuerpo?.type ? ` (${cuerpo.type})` : ''}${cuerpo?.title ? `: ${cuerpo.title}` : ''}`;
    } catch {
        return `PayHub respondió ${respuesta.status}`;
    }
};

// monto: texto con punto y 2 decimales. Se muestra al cliente montoACobrar (PayHub puede sumar centimos
// para distinguir cobros pendientes iguales)
export async function crearCobroPayHub(params: { referencia: string; monto: number; metadata?: Record<string, unknown> }): Promise<ICobroPayHub> {
    const { ruc, puntoVenta } = configuracion();
    const respuesta = await llamar('/v1/cobros-esperados', {
        method: 'POST',
        body: JSON.stringify({
            ruc,
            codigoPuntoVenta: puntoVenta,
            referenciaExterna: params.referencia,
            monto: params.monto.toFixed(2),
            billeteras: ['YAPE'],
            ajustarMontoUnico: true,
            expiraEnSegundos: EXPIRA_EN_SEGUNDOS,
            metadata: params.metadata ?? {},
        }),
    });
    if (!respuesta.ok) throw new Error(await mensajeError(respuesta));
    return await respuesta.json() as ICobroPayHub;
}

export async function consultarCobroPayHub(cobroId: string): Promise<ICobroPayHub> {
    const respuesta = await llamar(`/v1/cobros-esperados/${encodeURIComponent(cobroId)}`);
    if (!respuesta.ok) throw new Error(await mensajeError(respuesta));
    return await respuesta.json() as ICobroPayHub;
}

export type EstadoYapeDetectado = 'RECIBIDO' | 'CONCILIADO' | 'HUERFANO' | 'AMBIGUO' | 'REVISION';

// Yape que llego al celular de la caja, exista o no un cobro para el
export interface IYapeDetectadoPayHub {
    pagoId: string;
    monto: string;
    pagador?: string;
    billetera: string;
    estado: EstadoYapeDetectado;
    detectadoEn: string;
    recibidoEn: string;
    venta: { cobroId: string; referenciaExterna: string; montoACobrar: string; conciliadoEn?: string } | null;
}

export interface IYapesDetectados {
    yapes: IYapeDetectadoPayHub[];
    // Hora actual segun PayHub: el reloj de la estacion puede estar desfasado
    ahora: number;
}

const HORAS_YAPES = 12;
// Varios griferos comparten la caja: una sola consulta a PayHub sirve a todas las barras
const VIGENCIA_YAPES_MS = 2500;
// Si PayHub falla se conserva lo ultimo leido por un rato, para que la barra no parpadee
const TOLERANCIA_YAPES_MS = 60000;

let yapesCache: { yapes: IYapeDetectadoPayHub[]; horaPayHub: number; leidoEn: number } | null = null;
let yapesEnCurso: Promise<void> | null = null;
let yapesProximoIntento = 0;

const leerYapes = async (): Promise<void> => {
    try {
        const { ruc, puntoVenta } = configuracion();
        // Solo la primera pagina: los 100 mas recientes de las ultimas horas
        const filtros = new URLSearchParams({
            ruc,
            codigoPuntoVenta: puntoVenta,
            desde: new Date(Date.now() - HORAS_YAPES * 3600000).toISOString(),
            limite: '100',
        });
        const respuesta = await llamar(`/v1/pagos-detectados?${filtros}`);
        if (respuesta.status === 404) {
            // La consulta aun no esta desplegada en PayHub: la barra sigue solo con los cobros del sistema
            yapesCache = null;
            yapesProximoIntento = Date.now() + 60000;
            return;
        }
        if (!respuesta.ok) throw new Error(await mensajeError(respuesta));
        const { pagos } = await respuesta.json() as { pagos: IYapeDetectadoPayHub[] };
        const horaPayHub = Date.parse(respuesta.headers.get('date') ?? '');
        yapesCache = { yapes: pagos, horaPayHub: Number.isNaN(horaPayHub) ? Date.now() : horaPayHub, leidoEn: Date.now() };
        yapesProximoIntento = Date.now() + VIGENCIA_YAPES_MS;
    } catch (error) {
        yapesProximoIntento = Date.now() + 10000;
        console.error('[payhub] no se pudo listar los Yapes recibidos', error instanceof Error ? error.message : error);
    }
};

// null = PayHub no los pudo entregar. Ver un Yape aqui no marca ninguna venta como pagada: eso lo decide el cobro.
export async function listarYapesDetectados(): Promise<IYapesDetectados | null> {
    if (Date.now() >= yapesProximoIntento) {
        yapesEnCurso ??= leerYapes().finally(() => { yapesEnCurso = null; });
        await yapesEnCurso;
    }
    if (!yapesCache || Date.now() - yapesCache.leidoEn > TOLERANCIA_YAPES_MS) return null;
    return { yapes: yapesCache.yapes, ahora: yapesCache.horaPayHub + (Date.now() - yapesCache.leidoEn) };
}
