'use client';

import { useEffect, useRef, useState } from 'react';
import useSWR from 'swr';
import { IoCloseOutline, IoPhonePortraitOutline, IoSettingsOutline, IoVolumeHighOutline, IoVolumeMuteOutline } from 'react-icons/io5';
import { reintentarCobroYape } from '@/actions/pagos-yape';
import { EstadoPagoYape, IPagoYape, IRespuestaPagosYape, IYapeRecibido } from '@/interfaces';
import { currencyFormat, notify, toLocaleShow } from '@/utils';
import { hablar, textoYapeRecibido, vozBloqueada } from './voz';

const REFRESCO_MS = 3000;
// Con limite de tiempo: una consulta colgada detendria el refresco de la barra
const ESPERA_MAXIMA_MS = 15000;
const SEGUNDOS_POR_DEFECTO = 60;
const SEGUNDOS_MAXIMO = 3600;
// Un pago confirmado hace mas de esto ya no se anuncia (ej. al volver a entrar al sistema)
const SEGUNDOS_PARA_ANUNCIAR = 120;
// Los pagos resueltos dejan de llegar a las 12 horas: con estos ids recordados sobra
const MAXIMO_IDS = 300;

const ETIQUETAS: Record<EstadoPagoYape, { texto: string; clase: string }> = {
    CONCILIADO: { texto: 'Yape recibido', clase: 'border-green-500 bg-green-50 text-green-800' },
    PENDIENTE: { texto: 'Esperando el Yape', clase: 'border-amber-400 bg-amber-50 text-amber-800' },
    EXPIRADO: { texto: 'Expiró sin pago', clase: 'border-red-400 bg-red-50 text-red-700' },
    AMBIGUO: { texto: 'Revisar con el administrador', clase: 'border-orange-400 bg-orange-50 text-orange-800' },
    ERROR: { texto: 'No se pudo crear el cobro', clase: 'border-red-400 bg-red-50 text-red-700' },
};

const etiquetaRecibido = (yape: IYapeRecibido) => {
    if (yape.estado === 'AMBIGUO' || yape.estado === 'REVISION') return ETIQUETAS.AMBIGUO;
    if (yape.venta) return ETIQUETAS.CONCILIADO;
    return { texto: 'Yape recibido', clase: 'border-blue-500 bg-blue-50 text-blue-800' };
};

const consultarPagos = async (url: string): Promise<IRespuestaPagosYape> => {
    const respuesta = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(ESPERA_MAXIMA_MS) });
    if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`);
    return await respuesta.json();
};

interface IConfiguracion {
    // 0 = el pago recibido no se oculta solo
    segundos: number;
    voz: boolean;
}

const leer = <T,>(clave: string, porDefecto: T): T => {
    try {
        const valor = window.localStorage.getItem(clave);
        return valor ? JSON.parse(valor) as T : porDefecto;
    } catch {
        return porDefecto;
    }
};

const guardar = (clave: string, valor: unknown) => {
    try {
        window.localStorage.setItem(clave, JSON.stringify(valor));
    } catch { /* sin almacenamiento la barra funciona, solo no recuerda */ }
};

const hora = (fecha: string) => toLocaleShow(fecha).slice(11, 19);
const montoYape = (pago: IPagoYape) => Number(pago.monto_a_cobrar ?? pago.monto);
// Un cobro reintentado vuelve a mostrarse aunque el intento anterior se haya quitado
const claveOculto = (pago: IPagoYape) => `${pago.id}:${pago.estado}:${pago.cobro_id ?? ''}`;

// Al asociarse a una boleta propia vuelve a mostrarse, para que el grifero vea que esa venta quedo pagada
const claveOcultoRecibido = (yape: IYapeRecibido) => `${yape.pagoId}${yape.propio ? ':venta' : ''}`;
const segundosVisible = (yape: IYapeRecibido) => yape.propio && yape.segundos_desde_venta !== null
    ? Math.min(yape.segundos_desde_llegada, yape.segundos_desde_venta)
    : yape.segundos_desde_llegada;

interface Props {
    usuarioId: string;
}

export const BarraYape = ({ usuarioId }: Props) => {
    const claveConfig = 'yape-barra-config';
    const claveOcultos = `yape-barra-ocultos-${usuarioId}`;
    const claveAnunciados = `yape-barra-anunciados-pago-${usuarioId}`;

    const [config, setConfig] = useState<IConfiguracion>({ segundos: SEGUNDOS_POR_DEFECTO, voz: true });
    const [segundosTexto, setSegundosTexto] = useState(String(SEGUNDOS_POR_DEFECTO));
    const [ocultos, setOcultos] = useState<string[]>([]);
    const [listo, setListo] = useState(false);
    const [verConfig, setVerConfig] = useState(false);
    const [verAnteriores, setVerAnteriores] = useState(false);
    const [reintentando, setReintentando] = useState<number | null>(null);
    const [esperaToque, setEsperaToque] = useState(false);
    const porDecir = useRef<string[]>([]);

    const { data, error, mutate } = useSWR<IRespuestaPagosYape>('/api/pagos-yape', consultarPagos, {
        refreshInterval: REFRESCO_MS,
        refreshWhenHidden: true,
    });

    useEffect(() => {
        const guardada = leer<IConfiguracion>(claveConfig, { segundos: SEGUNDOS_POR_DEFECTO, voz: true });
        setConfig(guardada);
        setSegundosTexto(String(guardada.segundos));
        setOcultos(leer<string[]>(claveOcultos, []));
        setListo(true);
    }, [claveOcultos]);

    // Los avisos que el navegador bloqueo suenan con el primer toque en la pagina
    useEffect(() => {
        const alTocar = () => {
            porDecir.current.splice(0).forEach(hablar);
            setEsperaToque(false);
        };
        window.addEventListener('click', alTocar);
        window.addEventListener('keyup', alTocar);
        return () => {
            window.removeEventListener('click', alTocar);
            window.removeEventListener('keyup', alTocar);
        };
    }, []);

    // Cada Yape se anuncia una sola vez, aunque se recargue, se cambie de pantalla o despues se asocie a una boleta
    useEffect(() => {
        if (!listo || !data) return;
        const llegados = [
            // REVISION viene de una captura sin confirmar: se muestra, pero no se anuncia como recibido
            ...(data.recibidos ?? []).filter(y => y.estado !== 'REVISION')
                .map(y => ({ id: y.pagoId, monto: y.monto, segundos: y.segundos_desde_llegada })),
            ...data.pagos.filter(p => p.estado === 'CONCILIADO')
                .map(p => ({ id: p.pago_id ?? `cobro-${p.id}`, monto: montoYape(p), segundos: p.segundos_desde_cambio })),
        ];
        const anunciados = new Set(leer<string[]>(claveAnunciados, []));
        const nuevos = llegados.filter(y => !anunciados.has(y.id) && anunciados.add(y.id));
        if (nuevos.length === 0) return;
        guardar(claveAnunciados, Array.from(anunciados).slice(-MAXIMO_IDS));
        if (!config.voz) return;
        const textos = nuevos
            .filter(y => y.segundos <= SEGUNDOS_PARA_ANUNCIAR)
            .reverse()
            .map(y => textoYapeRecibido(y.monto));
        if (textos.length === 0) return;
        if (vozBloqueada()) {
            porDecir.current.push(...textos);
            setEsperaToque(true);
        } else {
            textos.forEach(hablar);
        }
    }, [data, listo, config.voz, claveAnunciados]);

    const cambiarConfig = (cambio: Partial<IConfiguracion>) => {
        const nueva = { ...config, ...cambio };
        setConfig(nueva);
        guardar(claveConfig, nueva);
    };

    const confirmarSegundos = () => {
        const valor = Math.floor(Number(segundosTexto));
        const segundos = segundosTexto.trim() === '' || !Number.isFinite(valor)
            ? config.segundos
            : Math.min(SEGUNDOS_MAXIMO, Math.max(0, valor));
        setSegundosTexto(String(segundos));
        cambiarConfig({ segundos });
    };

    const quitar = (clave: string) => {
        const nuevos = [...ocultos, clave].slice(-MAXIMO_IDS);
        setOcultos(nuevos);
        guardar(claveOcultos, nuevos);
    };

    const reintentar = async (id: number) => {
        if (reintentando !== null) return;
        setReintentando(id);
        try {
            const { status, message } = await reintentarCobroYape(id);
            notify({ message, type: status ? 'success' : 'error' });
            await mutate();
        } catch {
            notify({ message: 'No se pudo crear el cobro, intente nuevamente', type: 'error' });
        } finally {
            setReintentando(null);
        }
    };

    const vigente = (segundos: number) => config.segundos === 0 || segundos < config.segundos;
    const estaEnPantalla = (y: IYapeRecibido) => vigente(segundosVisible(y)) && !ocultos.includes(claveOcultoRecibido(y));
    const deLaCaja = listo ? data?.recibidos ?? [] : [];
    // "Ver anteriores" trae de vuelta los que ya se ocultaron por tiempo o con la X
    const recibidos = deLaCaja.filter(y => verAnteriores || estaEnPantalla(y));
    const anteriores = deLaCaja.filter(y => !estaEnPantalla(y)).length;
    const idsRecibidos = new Set((data?.recibidos ?? []).map(y => y.pagoId));

    // Solo lo recibido se oculta por tiempo: lo que falta cobrar se queda hasta resolverlo o quitarlo
    const visibles = !listo ? [] : (data?.pagos ?? []).filter(p => {
        if (p.estado === 'PENDIENTE') return true;
        // Ya esta en la lista de Yapes de la caja
        if (p.pago_id && idsRecibidos.has(p.pago_id)) return false;
        // Recien emitida: el cobro todavia se esta creando en PayHub (hasta 24 segundos si no responde)
        if (p.estado === 'ERROR' && !p.error && p.segundos_desde_cambio < 30) return false;
        if (ocultos.includes(claveOculto(p))) return false;
        return p.estado !== 'CONCILIADO' || vigente(p.segundos_desde_cambio);
    });

    return (
        <aside aria-label="Pagos Yape" className="barra-yape print:hidden">
            <div className="md:sticky md:top-2 flex flex-col max-h-[40vh] md:max-h-none md:h-[calc(100vh-9.5rem)] rounded-r-lg border border-l-0 border-gray-200 bg-white shadow">
                <div className="flex items-center gap-1 border-b border-gray-200 px-3 py-2">
                    <IoPhonePortraitOutline size={20} className="shrink-0" />
                    <h2 className="flex-1 font-bold">Pagos Yape</h2>
                    <button
                        type="button"
                        className="rounded p-1 hover:bg-gray-100"
                        aria-label={config.voz ? 'Silenciar la voz' : 'Activar la voz'}
                        title={config.voz ? 'Silenciar la voz' : 'Activar la voz'}
                        onClick={() => cambiarConfig({ voz: !config.voz })}
                    >
                        {config.voz ? <IoVolumeHighOutline size={20} /> : <IoVolumeMuteOutline size={20} className="text-red-600" />}
                    </button>
                    <button
                        type="button"
                        className={`rounded p-1 hover:bg-gray-100 ${verConfig ? 'bg-gray-200' : ''}`}
                        aria-label="Configurar"
                        aria-expanded={verConfig}
                        title="Configurar"
                        onClick={() => setVerConfig(!verConfig)}
                    >
                        <IoSettingsOutline size={20} />
                    </button>
                </div>

                {verConfig && (
                    <div className="border-b border-gray-200 bg-gray-50 px-3 py-2 text-sm">
                        <label htmlFor="yape-segundos" className="block">Segundos que dura el mensaje</label>
                        <div className="mt-1 flex items-center gap-2">
                            <input
                                id="yape-segundos"
                                type="number"
                                min={0}
                                max={SEGUNDOS_MAXIMO}
                                className="w-20 rounded border border-gray-300 px-2 py-1"
                                value={segundosTexto}
                                onChange={e => setSegundosTexto(e.target.value)}
                                onBlur={confirmarSegundos}
                                onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                            />
                            <button type="button" className="text-blue-700 underline" onClick={() => hablar(textoYapeRecibido(10))}>
                                Probar voz
                            </button>
                        </div>
                        <p className="mt-1 text-xs text-gray-500">Con 0 no se oculta solo.</p>
                    </div>
                )}

                {esperaToque && (
                    <p className="bg-blue-50 px-3 py-2 text-sm text-blue-800">Toca la pantalla para escuchar los avisos.</p>
                )}
                {error && (
                    <p className="bg-red-50 px-3 py-2 text-sm text-red-700">No se pudieron actualizar los pagos. Se reintenta solo.</p>
                )}

                <div className="flex flex-1 flex-col gap-2 overflow-y-auto p-2" aria-live="polite">
                    {data && visibles.length + recibidos.length === 0 && (
                        <p className="p-2 text-sm text-gray-500">Sin pagos por mostrar.</p>
                    )}
                    {/* Arriba lo que falta cobrar, luego lo recibido y al final lo que no se pago */}
                    {recibidos.map(yape => (
                        <div key={yape.pagoId} className={`fade-in relative order-2 shrink-0 rounded border-l-4 p-2 pr-8 text-sm ${etiquetaRecibido(yape).clase}`}>
                            {estaEnPantalla(yape) && (
                                <button
                                    type="button"
                                    className="absolute right-1 top-1 rounded p-1 hover:bg-black/10"
                                    aria-label={`Quitar el Yape de ${currencyFormat(yape.monto)}`}
                                    title="Quitar"
                                    onClick={() => quitar(claveOcultoRecibido(yape))}
                                >
                                    <IoCloseOutline size={18} />
                                </button>
                            )}
                            <p className="font-semibold">{etiquetaRecibido(yape).texto}</p>
                            <p className="text-2xl font-bold">{currencyFormat(yape.monto)}</p>
                            <p className="font-semibold text-gray-900">{yape.pagador || 'Nombre no disponible'}</p>
                            <div className="text-gray-700">
                                <p>{yape.venta ?? 'Sin venta'}</p>
                                <p>Hora: {yape.hora}</p>
                                <p>Cód. de seguridad: <span className="font-semibold text-gray-900">{yape.codigo_seguridad ?? '—'}</span></p>
                            </div>
                        </div>
                    ))}
                    {visibles.map(pago => {
                        const etiqueta = ETIQUETAS[pago.estado];
                        const recibido = pago.estado === 'CONCILIADO';
                        const ajustado = Math.abs(montoYape(pago) - Number(pago.monto)) > 0.001;
                        return (
                            <div key={pago.id} className={`fade-in relative shrink-0 rounded border-l-4 p-2 pr-8 text-sm ${pago.estado === 'PENDIENTE' ? 'order-1' : 'order-3'} ${etiqueta.clase}`}>
                                {pago.estado !== 'PENDIENTE' && (
                                    <button
                                        type="button"
                                        className="absolute right-1 top-1 rounded p-1 hover:bg-black/10"
                                        aria-label={`Quitar el pago de ${pago.numeracion}`}
                                        title="Quitar"
                                        onClick={() => quitar(claveOculto(pago))}
                                    >
                                        <IoCloseOutline size={18} />
                                    </button>
                                )}
                                <p className="font-semibold">{etiqueta.texto}</p>
                                <p className="text-2xl font-bold">{currencyFormat(montoYape(pago))}</p>
                                {recibido && <p className="font-semibold text-gray-900">{pago.pagador || 'Nombre no disponible'}</p>}
                                <div className="text-gray-700">
                                    <p>{pago.numeracion}</p>
                                    {ajustado && <p>Venta: {currencyFormat(Number(pago.monto))}</p>}
                                    {recibido && <p>Hora: {hora(pago.pagado_en ?? pago.conciliado_en ?? pago.fecha_creacion)}</p>}
                                    {recibido && pago.codigo_operacion && <p>Operación: {pago.codigo_operacion}</p>}
                                    {pago.estado === 'PENDIENTE' && <p>El cliente debe yapear este monto exacto{pago.expira_en ? ` hasta las ${hora(pago.expira_en)}` : ''}.</p>}
                                    {pago.estado === 'ERROR' && pago.error && <p className="text-xs">{pago.error}</p>}
                                </div>
                                {(pago.estado === 'ERROR' || pago.estado === 'EXPIRADO') && (
                                    <button
                                        type="button"
                                        className={`${reintentando === pago.id ? 'btn-disabled' : 'btn-primary'} mt-2 px-3 py-1 text-xs`}
                                        disabled={reintentando !== null}
                                        onClick={() => reintentar(pago.id)}
                                    >
                                        {reintentando === pago.id ? 'Creando...' : 'Crear cobro nuevo'}
                                    </button>
                                )}
                            </div>
                        );
                    })}
                </div>

                {(anteriores > 0 || verAnteriores) && (
                    <button
                        type="button"
                        className="border-t border-gray-200 px-3 py-2 text-sm text-blue-700 hover:bg-gray-50"
                        onClick={() => setVerAnteriores(!verAnteriores)}
                    >
                        {verAnteriores ? 'Ocultar anteriores' : `Ver anteriores (${anteriores})`}
                    </button>
                )}
            </div>
        </aside>
    );
};
