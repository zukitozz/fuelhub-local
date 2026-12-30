'use client';

import { useEffect, useRef, useState } from 'react';
import useSWR from 'swr';
import { IoCloseOutline, IoSettingsOutline, IoVolumeHighOutline, IoVolumeMuteOutline } from 'react-icons/io5';
import { IRespuestaPagosYape, IYapeRecibido } from '@/interfaces';
import { currencyFormat } from '@/utils';
import { CONSULTA_YAPES, URL_YAPES } from './consulta';
import { LogoYape } from './LogoYape';
import { hablar, textoYapeRecibido, vozBloqueada } from './voz';

const SEGUNDOS_POR_DEFECTO = 60;
const SEGUNDOS_MAXIMO = 3600;
// Un Yape que llego hace mas de esto ya no se anuncia (ej. al volver a entrar al sistema)
const SEGUNDOS_PARA_ANUNCIAR = 120;
// Los Yapes dejan de llegar a las 12 horas: con estos ids recordados sobra
const MAXIMO_IDS = 300;

const etiqueta = (yape: IYapeRecibido) => {
    if (yape.venta) return { texto: yape.venta, borde: 'border-l-green-600', color: 'text-green-700' };
    if (yape.estado === 'REVISION') return { texto: 'Revisar con el administrador', borde: 'border-l-orange-400', color: 'text-orange-700' };
    return { texto: 'Sin comprobante', borde: 'border-l-[#742284]', color: 'text-gray-600' };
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

// Al asociarse a un comprobante propio vuelve a mostrarse, para que el grifero vea que quedo asociado
const claveOculto = (yape: IYapeRecibido) => `${yape.pagoId}${yape.propio ? ':venta' : ''}`;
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
    const [esperaToque, setEsperaToque] = useState(false);
    const porDecir = useRef<string[]>([]);

    const { data, error } = useSWR<IRespuestaPagosYape>(URL_YAPES, CONSULTA_YAPES.leer, CONSULTA_YAPES.opciones);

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

    // Cada Yape se anuncia una sola vez, aunque se recargue, se cambie de pantalla o despues se asocie a un comprobante
    useEffect(() => {
        if (!listo || !data) return;
        // REVISION viene de una captura sin confirmar: se muestra, pero no se anuncia como recibido
        const llegados = (data.recibidos ?? []).filter(y => y.estado !== 'REVISION');
        const anunciados = new Set(leer<string[]>(claveAnunciados, []));
        const nuevos = llegados.filter(y => !anunciados.has(y.pagoId) && anunciados.add(y.pagoId));
        if (nuevos.length === 0) return;
        guardar(claveAnunciados, Array.from(anunciados).slice(-MAXIMO_IDS));
        if (!config.voz) return;
        const textos = nuevos
            .filter(y => y.segundos_desde_llegada <= SEGUNDOS_PARA_ANUNCIAR)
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

    const vigente = (segundos: number) => config.segundos === 0 || segundos < config.segundos;
    const estaEnPantalla = (y: IYapeRecibido) => vigente(segundosVisible(y)) && !ocultos.includes(claveOculto(y));
    const deLaCaja = listo ? data?.recibidos ?? [] : [];
    // "Ver anteriores" trae de vuelta los que ya se ocultaron por tiempo o con la X
    const recibidos = deLaCaja.filter(y => verAnteriores || estaEnPantalla(y));
    const anteriores = deLaCaja.filter(y => !estaEnPantalla(y)).length;

    return (
        <aside aria-label="Yapes recibidos" className="barra-yape print:hidden">
            <div className="md:sticky md:top-2 flex flex-col max-h-[40vh] md:max-h-none md:h-[calc(100vh-9.5rem)] overflow-hidden rounded-r-lg border border-l-0 border-[#742284]/25 bg-white shadow">
                <div className="flex items-center gap-1 bg-[#742284] px-3 py-2 text-white">
                    <LogoYape />
                    <h2 className="ml-1 flex-1 font-bold">Yapes recibidos</h2>
                    <button
                        type="button"
                        className="rounded p-1 hover:bg-white/20"
                        aria-label={config.voz ? 'Silenciar la voz' : 'Activar la voz'}
                        title={config.voz ? 'Silenciar la voz' : 'Activar la voz'}
                        onClick={() => cambiarConfig({ voz: !config.voz })}
                    >
                        {config.voz ? <IoVolumeHighOutline size={20} /> : <IoVolumeMuteOutline size={20} className="text-amber-300" />}
                    </button>
                    <button
                        type="button"
                        className={`rounded p-1 hover:bg-white/20 ${verConfig ? 'bg-white/25' : ''}`}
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
                            <button type="button" className="text-[#742284] underline" onClick={() => hablar(textoYapeRecibido(10))}>
                                Probar voz
                            </button>
                        </div>
                        <p className="mt-1 text-xs text-gray-500">Con 0 no se oculta solo.</p>
                    </div>
                )}

                {esperaToque && (
                    <p className="bg-[#10cbb4]/15 px-3 py-2 text-sm text-[#742284]">Toca la pantalla para escuchar los avisos.</p>
                )}
                {(error || data?.recibidos === null) && (
                    <p className="bg-red-50 px-3 py-2 text-sm text-red-700">No se pudieron leer los Yapes. Se reintenta solo.</p>
                )}

                <div className="flex flex-1 flex-col gap-2 overflow-y-auto bg-[#742284]/5 p-2" aria-live="polite">
                    {data?.recibidos && recibidos.length === 0 && (
                        <p className="p-2 text-sm text-gray-500">Sin Yapes por mostrar.</p>
                    )}
                    {recibidos.map(yape => {
                        const { texto, borde, color } = etiqueta(yape);
                        return (
                            <div key={yape.pagoId} className={`fade-in relative shrink-0 rounded border border-l-4 border-gray-200 bg-white p-2 pr-8 text-sm ${borde}`}>
                                {estaEnPantalla(yape) && (
                                    <button
                                        type="button"
                                        className="absolute right-1 top-1 rounded p-1 hover:bg-black/10"
                                        aria-label={`Quitar el Yape de ${currencyFormat(yape.monto)}`}
                                        title="Quitar"
                                        onClick={() => quitar(claveOculto(yape))}
                                    >
                                        <IoCloseOutline size={18} />
                                    </button>
                                )}
                                <p className="text-2xl font-bold text-[#742284]">{currencyFormat(yape.monto)}</p>
                                <p className="font-semibold text-gray-900">{yape.pagador || 'Nombre no disponible'}</p>
                                <p className="text-gray-700">Hora: {yape.hora}</p>
                                <p className="text-gray-700">Cód. de seguridad: <span className="font-semibold text-gray-900">{yape.codigo_seguridad ?? '—'}</span></p>
                                <p className={`font-semibold ${color}`}>{texto}</p>
                            </div>
                        );
                    })}
                </div>

                {(anteriores > 0 || verAnteriores) && (
                    <button
                        type="button"
                        className="border-t border-gray-200 px-3 py-2 text-sm text-[#742284] hover:bg-[#742284]/5"
                        onClick={() => setVerAnteriores(!verAnteriores)}
                    >
                        {verAnteriores ? 'Ocultar anteriores' : `Ver anteriores (${anteriores})`}
                    </button>
                )}
            </div>
        </aside>
    );
};
