"use client";
import { useRef, useState } from "react";
import { previsualizarReemision, reemitirFactura } from "@/actions/reemisiones";
import { IReemisionPrevia, MotivoReemision, MOTIVOS_REEMISION } from "@/interfaces";
import { notify } from "@/utils";

// Resultado de reemitir una fila en esta sesion de la pantalla
type Resultado = { ok: boolean; mensaje: string };

// Solo para esta tabla: el cliente filtra sus facturas erroneas en Excel con esta descripcion. Es una referencia,
// el error real va a continuacion y lo guardado en la base no cambia.
const DESCRIPCION_FILTRO_CLIENTE = 'Usuario o contraseña incorrectos';
const textoError = (errors: string) =>
    errors.startsWith(DESCRIPCION_FILTRO_CLIENTE) ? errors : `${DESCRIPCION_FILTRO_CLIENTE} | ${errors}`;
const tieneError = (f: IReemisionPrevia) => !!f.errors && f.errors !== 'null';
// Sin enviar y sin error guardado: la descripcion va en el estado, solo si se emitio entre estas fechas (inclusive).
// Las posteriores siguen en proceso de envio, dentro del plazo de 3 dias de SUNAT.
const SIN_ENVIAR_DESDE = '2026-12-01';
const SIN_ENVIAR_HASTA = '2026-12-20';
const enRangoSinEnviar = (f: IReemisionPrevia) =>
    !!f.fecha_emision && f.fecha_emision >= SIN_ENVIAR_DESDE && f.fecha_emision <= SIN_ENVIAR_HASTA;
const textoEstado = (f: IReemisionPrevia) =>
    f.enviado ? 'Enviada' : tieneError(f) || !enRangoSinEnviar(f) ? 'Sin enviar' : `${DESCRIPCION_FILTRO_CLIENTE} | Sin enviar`;

export const ReemisionPanel = () => {
    const [texto, setTexto] = useState('');
    const [motivo, setMotivo] = useState<MotivoReemision>('RECHAZADA_FUERA_DE_FECHA');
    const [detalle, setDetalle] = useState('');
    const [filas, setFilas] = useState<IReemisionPrevia[]>([]);
    const [resultados, setResultados] = useState<Record<string, Resultado>>({});
    const [cargando, setCargando] = useState(false);
    const [procesando, setProcesando] = useState(false);
    const [avance, setAvance] = useState({ hechas: 0, total: 0 });
    const [confirmando, setConfirmando] = useState(false);
    // Evita doble clic: el ref es sincronico, el estado no
    const enProceso = useRef(false);
    const detener = useRef(false);

    const elegibles = filas.filter(f => f.elegible && f.ComprobanteId && !resultados[f.numeracion]?.ok);
    const totalElegible = elegibles.reduce((s, f) => s + (Number(f.total) || 0), 0);

    const previsualizar = async () => {
        setCargando(true);
        setConfirmando(false);
        try {
            const r = await previsualizarReemision(texto);
            notify({ message: r.message, type: r.status ? 'success' : 'error' });
            setFilas(r.filas);
            setResultados({});
        } finally {
            setCargando(false);
        }
    };

    // Una por una y en orden: cada factura consume el siguiente correlativo de la serie del administrador
    const reemitir = async () => {
        if (enProceso.current || elegibles.length === 0) return;
        enProceso.current = true;
        detener.current = false;
        setProcesando(true);
        setConfirmando(false);
        const lote = [...elegibles];
        setAvance({ hechas: 0, total: lote.length });
        let ok = 0, fallidas = 0;
        try {
            for (const fila of lote) {
                if (detener.current) break;
                const r = await reemitirFactura(Number(fila.ComprobanteId), motivo, detalle);
                setResultados(prev => ({ ...prev, [fila.numeracion]: { ok: r.status, mensaje: r.message } }));
                if (r.status) ok++; else fallidas++;
                setAvance(prev => ({ ...prev, hechas: prev.hechas + 1 }));
            }
            notify({
                message: `Reemitidas: ${ok}${fallidas ? `. Con error: ${fallidas} (se pueden volver a intentar)` : ''}${detener.current ? '. Detenido a pedido' : ''}`,
                type: fallidas ? 'error' : 'success',
            });
        } finally {
            enProceso.current = false;
            setProcesando(false);
        }
    };

    return (
        <div className="flex flex-col gap-4">
            <p className="text-sm text-gray-600">
                Para SUNAT una factura rechazada por fecha o no enviada a tiempo no existe: no se anula. Aquí se emite una factura
                nueva por cada una, con la fecha de hoy, la serie del administrador y los mismos cliente, productos y montos. La
                original queda marcada como no aceptada y enlazada con la nueva en el reporte de declaración mensual. Las nuevas no
                se imprimen solas: reimprímelas desde el histórico para entregarlas al cliente.
            </p>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="md:col-span-2 flex flex-col gap-1">
                    <label htmlFor="numeraciones" className="text-sm font-semibold">Facturas a reemitir (una por línea)</label>
                    <textarea
                        id="numeraciones"
                        className="border rounded p-2 font-mono text-sm h-40"
                        placeholder={"F003-012677\nF003-012686"}
                        value={texto}
                        disabled={procesando}
                        onChange={e => setTexto(e.target.value)} />
                </div>
                <div className="flex flex-col gap-3">
                    <div className="flex flex-col gap-1">
                        <label htmlFor="motivo" className="text-sm font-semibold">Motivo</label>
                        <select id="motivo" className="border rounded p-2 text-sm" value={motivo} disabled={procesando}
                            onChange={e => setMotivo(e.target.value as MotivoReemision)}>
                            {(Object.keys(MOTIVOS_REEMISION) as MotivoReemision[]).map(m => (
                                <option key={m} value={m}>{MOTIVOS_REEMISION[m]}</option>
                            ))}
                        </select>
                    </div>
                    <div className="flex flex-col gap-1">
                        <label htmlFor="detalle" className="text-sm font-semibold">Detalle (opcional)</label>
                        <input id="detalle" className="border rounded p-2 text-sm" value={detalle} disabled={procesando}
                            maxLength={300} onChange={e => setDetalle(e.target.value)} />
                    </div>
                    <button className={`${cargando || procesando ? 'btn-disabled' : 'btn-primary'} px-5 py-2`}
                        disabled={cargando || procesando} onClick={previsualizar}>
                        {cargando ? 'Revisando...' : 'Revisar lista'}
                    </button>
                </div>
            </div>

            {filas.length > 0 && (
                <>
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t pt-4">
                        <span className="text-sm">
                            <b>{elegibles.length}</b> por reemitir de {filas.length}, total S/ {totalElegible.toFixed(2)}
                            {procesando && <> · avance {avance.hechas} de {avance.total}</>}
                        </span>
                        <div className="flex gap-2">
                            {procesando && (
                                <button className="px-4 py-2 rounded border border-red-400 text-red-700 hover:bg-red-50"
                                    onClick={() => { detener.current = true; }}>
                                    Detener
                                </button>
                            )}
                            {!procesando && !confirmando && (
                                <button className={`${elegibles.length ? 'btn-primary' : 'btn-disabled'} px-5 py-2`}
                                    disabled={!elegibles.length} onClick={() => setConfirmando(true)}>
                                    Reemitir {elegibles.length} facturas
                                </button>
                            )}
                            {!procesando && confirmando && (
                                <>
                                    <button className="btn-primary px-5 py-2" onClick={reemitir}>
                                        Confirmar: emitir {elegibles.length} facturas nuevas
                                    </button>
                                    <button className="px-4 py-2 rounded border" onClick={() => setConfirmando(false)}>Cancelar</button>
                                </>
                            )}
                        </div>
                    </div>
                    {confirmando && (
                        <p className="text-sm text-red-700">
                            Esto emite comprobantes reales que se envían a SUNAT y no se puede deshacer. Deben llegar a SUNAT dentro de 3 días.
                        </p>
                    )}
                    <div className="overflow-x-auto border rounded-lg">
                        <table className="min-w-full divide-y divide-gray-200 text-sm">
                            <thead className="bg-gray-50">
                                <tr>
                                    {['Factura', 'Emisión', 'Cliente', 'Total', 'Estado actual', 'Reemisión'].map(t => (
                                        <th key={t} className="px-3 py-2 text-left text-xs font-bold text-gray-500 uppercase">{t}</th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-200">
                                {filas.map(f => {
                                    const r = resultados[f.numeracion];
                                    return (
                                        <tr key={f.numeracion} className={f.elegible ? '' : 'bg-gray-50 text-gray-500'}>
                                            <td className="px-3 py-2 font-medium whitespace-nowrap">{f.numeracion}</td>
                                            <td className="px-3 py-2 whitespace-nowrap">{f.fecha_emision || ''}</td>
                                            <td className="px-3 py-2">{f.numero_documento ? `${f.numero_documento} ${f.razon_social || ''}` : ''}</td>
                                            <td className="px-3 py-2 whitespace-nowrap">{f.total != null ? `S/ ${Number(f.total).toFixed(2)}` : ''}</td>
                                            <td className="px-3 py-2 text-xs">
                                                {f.ComprobanteId ? textoEstado(f) : ''}
                                                {tieneError(f) && f.errors && <div className="text-red-700">{textoError(f.errors)}</div>}
                                                {f.aviso && <div className="text-amber-700">{f.aviso}</div>}
                                            </td>
                                            <td className="px-3 py-2 text-xs">
                                                {r ? <span className={r.ok ? 'text-green-700' : 'text-red-700'}>{r.mensaje}</span>
                                                    : f.elegible
                                                        ? (f.reemision_estado === 'PENDIENTE' ? `Quedó a medias${f.nuevo_numeracion ? ` (${f.nuevo_numeracion})` : ''}: se retoma` : 'Lista para reemitir')
                                                        : <span className="text-red-700">{f.motivo_bloqueo}</span>}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </>
            )}
        </div>
    );
};
