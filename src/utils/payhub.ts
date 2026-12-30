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

// Caja de PayHub: cada isla tiene la suya, con su propio celular
export interface ICajaPayHub {
    ruc: string;
    puntoVenta: string;
}

const TIMEOUT_MS = 6000;
const EXPIRA_EN_SEGUNDOS = 300;

export const payhubActivo = (): boolean => process.env.PAYHUB_ACTIVO === 'true';

// El codigo es el mismo que muestra el celular en PayHub Go: RUC-punto de venta (ej. 20123456789-L01-CAJA01)
export const leerCodigoCaja = (codigo: string | null | undefined): ICajaPayHub | null => {
    const partes = /^(\d{11})-(\S+)$/.exec((codigo ?? '').trim().toUpperCase());
    return partes ? { ruc: partes[1], puntoVenta: partes[2] } : null;
};

const configuracion = () => {
    const api = process.env.PAYHUB_API_URL;
    const tokenUrl = process.env.PAYHUB_TOKEN_URL;
    const clientId = process.env.PAYHUB_CLIENT_ID;
    const clientSecret = process.env.PAYHUB_CLIENT_SECRET;
    if (!api || !tokenUrl || !clientId || !clientSecret) {
        throw new Error('PayHub no está configurado: faltan variables PAYHUB_* en el servidor');
    }
    return { api: api.replace(/\/+$/, ''), tokenUrl, clientId, clientSecret };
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
export async function crearCobroPayHub(params: { caja: ICajaPayHub; referencia: string; monto: number; metadata?: Record<string, unknown> }): Promise<ICobroPayHub> {
    const { ruc, puntoVenta } = params.caja;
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
    // Codigo de la notificacion de Yape. Texto (puede empezar con cero) y puede repetirse: no identifica al pago
    codigoSeguridad?: string | null;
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
// Varias pantallas pueden mirar la misma caja: una sola consulta a PayHub sirve a todas
const VIGENCIA_YAPES_MS = 2500;
// Si PayHub falla se conserva lo ultimo leido por un rato, para que la barra no parpadee
const TOLERANCIA_YAPES_MS = 60000;

interface ILecturaCaja {
    cache: { yapes: IYapeDetectadoPayHub[]; horaPayHub: number; leidoEn: number } | null;
    enCurso: Promise<void> | null;
    proximoIntento: number;
}

// Una lectura por caja: los Yapes de una isla nunca se mezclan con los de otra
const lecturas = new Map<string, ILecturaCaja>();

const leerYapes = async ({ ruc, puntoVenta }: ICajaPayHub, lectura: ILecturaCaja): Promise<void> => {
    try {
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
            lectura.cache = null;
            lectura.proximoIntento = Date.now() + 60000;
            return;
        }
        if (!respuesta.ok) throw new Error(await mensajeError(respuesta));
        const { pagos } = await respuesta.json() as { pagos: IYapeDetectadoPayHub[] };
        const horaPayHub = Date.parse(respuesta.headers.get('date') ?? '');
        lectura.cache = { yapes: pagos, horaPayHub: Number.isNaN(horaPayHub) ? Date.now() : horaPayHub, leidoEn: Date.now() };
        lectura.proximoIntento = Date.now() + VIGENCIA_YAPES_MS;
    } catch (error) {
        lectura.proximoIntento = Date.now() + 10000;
        console.error('[payhub] no se pudo listar los Yapes recibidos', error instanceof Error ? error.message : error);
    }
};

// null = PayHub no los pudo entregar. Ver un Yape aqui no marca ninguna venta como pagada: eso lo decide el cobro.
export async function listarYapesDetectados(caja: ICajaPayHub): Promise<IYapesDetectados | null> {
    const clave = `${caja.ruc}-${caja.puntoVenta}`;
    const lectura = lecturas.get(clave) ?? { cache: null, enCurso: null, proximoIntento: 0 };
    lecturas.set(clave, lectura);
    if (Date.now() >= lectura.proximoIntento) {
        lectura.enCurso ??= leerYapes(caja, lectura).finally(() => { lectura.enCurso = null; });
        await lectura.enCurso;
    }
    const { cache } = lectura;
    if (!cache || Date.now() - cache.leidoEn > TOLERANCIA_YAPES_MS) return null;
    return { yapes: cache.yapes, ahora: cache.horaPayHub + (Date.now() - cache.leidoEn) };
}
