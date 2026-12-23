"use client";

import { useState, useEffect } from "react";
import useSWR from 'swr';
import * as XLSX from 'xlsx';
import { IoDownloadOutline } from "react-icons/io5";
import { currencyFormat, toLocaleOnlyDate, toLocaleShow } from "@/utils";
import { obtieneReporteComprobantes, obtieneReporteComprobantesExport } from "@/actions/reportes/get-reporte";

const PER_PAGE = 50;

// Interface para tipar los datos que vendrán de la API
const fetcher = (boletas: boolean, factura: boolean, notasCredito: boolean, notasDespacho: boolean, calibracion: boolean, fechaInicio: string, fechaFin: string, usuario: string, ruc: string, page: number) =>
    obtieneReporteComprobantes({ boletas, factura, notasCredito, notasDespacho, calibracion, fechaInicio, fechaFin, usuario, ruc, page, perPage: PER_PAGE });

// Con miles de comprobantes acumulados, mostrar un boton por cada pagina seria
// inmanejable: se recorta a una ventana alrededor de la pagina actual mas primera/ultima.
const paginasVisibles = (actual: number, total: number): (number | '...')[] => {
    if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
    const paginas = new Set([1, total, actual, actual - 1, actual + 1, actual - 2, actual + 2]);
    const ordenadas = Array.from(paginas).filter(p => p >= 1 && p <= total).sort((a, b) => a - b);
    const resultado: (number | '...')[] = [];
    ordenadas.forEach((p, i) => {
        if (i > 0 && p - (ordenadas[i - 1] as number) > 1) resultado.push('...');
        resultado.push(p);
    });
    return resultado;
};

const TIPOS_COMPROBANTE = [
    { key: "boletas", label: "Boletas" },
    { key: "facturas", label: "Facturas" },
    { key: "notasCredito", label: "N. crédito" },
    { key: "notasDespacho", label: "N. despacho" },
    { key: "calibracion", label: "Calibración" },
] as const;

export const ReporteComprobantes = () => {
    // 1. Estados de los Filtros
    const [fechaInicio, setFechaInicio] = useState<string>(toLocaleOnlyDate(new Date()));
    const [fechaFin, setFechaFin] = useState<string>(toLocaleOnlyDate(new Date()));
    const [usuario, setUsuario] = useState<string>("");
    const [ruc, setRuc] = useState<string>("");

    // 2. Estados de los toggles de tipo de comprobante
    const [comprobantes, setComprobantes] = useState({
        boletas: true,
        facturas: true,
        notasCredito: false,
        notasDespacho: false,
        calibracion: false,
    });

    const [page, setPage] = useState(1);

    const { data, isValidating, isLoading, mutate } = useSWR(
        `${process.env.NEXT_PUBLIC_URL}/api-reporte-comprobantes`,
        () => fetcher(
            comprobantes.boletas,
            comprobantes.facturas,
            comprobantes.notasCredito,
            comprobantes.notasDespacho,
            comprobantes.calibracion,
            fechaInicio,
            fechaFin,
            usuario,
            ruc,
            page
        )
    );

    const handleToggle = (key: keyof typeof comprobantes) => {
        setComprobantes(prev => ({ ...prev, [key]: !prev[key] }));
    };

    const [exportando, setExportando] = useState(false);

    const exportToExcel = async () => {
        setExportando(true);
        try {
            const todos = await obtieneReporteComprobantesExport({
                boletas: comprobantes.boletas,
                factura: comprobantes.facturas,
                notasCredito: comprobantes.notasCredito,
                notasDespacho: comprobantes.notasDespacho,
                calibracion: comprobantes.calibracion,
                fechaInicio,
                fechaFin,
                usuario,
                ruc,
            });
            if (todos.length === 0) return;
            //El orden de las claves es el orden de las columnas del Excel. Quedan fuera:
            //url (solo sirve para el boton PDF de la pantalla), fechahora (es el despacho,
            //pero como Date cruda xlsx la corre con la zona horaria del navegador: ese dato
            //ya viene bien en inicio_despacho/fin_despacho) y hora_emision (fecha_emision
            //ya trae fecha y hora).
            //fecha_hora se guarda como string de hora local con offset +00:00 (no es UTC real),
            //por eso se lee con toLocaleShow (misma funcion que usa la tabla en pantalla) y no
            //con un Date crudo.
            const filas = todos.map(item => ({
                id: item.id,
                comprobante: item.comprobante,
                inicio_despacho: item.inicio_despacho,
                fin_despacho: item.fin_despacho,
                fecha_emision: toLocaleShow(item.fecha),
                numero_documento: item.numero_documento,
                receptor: item.receptor,
                placa: item.placa,
                dec_combustible: item.dec_combustible,
                productos: item.productos,
                total: item.total,
                usuario: item.usuario,
                inicio_medidor: item.inicio_medidor,
                fin_medidor: item.fin_medidor,
                cantidad: item.cantidad,
                isla: item.isla,
                pistola: item.pistola,
                precio_producto: item.precio_producto,
                pago_efectivo: item.pago_efectivo,
                pago_tarjeta: item.pago_tarjeta,
                pago_yape: item.pago_yape,
                reemitida: item.reemitida_en ? `REEMITIDA EN ${item.reemitida_en}` : '',
            }));
            const worksheet = XLSX.utils.json_to_sheet(filas);
            const workbook = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(workbook, worksheet, "Comprobantes");
            XLSX.writeFile(workbook, `Reporte_Comprobantes_${fechaInicio}_a_${fechaFin}.xlsx`);
        } finally {
            setExportando(false);
        }
    };

    // Al cambiar cualquier filtro se vuelve a la pagina 1: la pagina 3 de un filtro
    // anterior probablemente ni exista en el resultado nuevo.
    useEffect(() => {
        setPage(1);
    }, [fechaInicio, fechaFin, usuario, ruc, comprobantes]);

    useEffect(() => {
        mutate();
    }, [fechaInicio, fechaFin, usuario, ruc, comprobantes, page]);

    return (
        <div className="col-span-2 bg-white rounded-lg shadow-md p-6 flex flex-col gap-4">

            {/* ENCABEZADO Y BOTÓN EXCEL */}
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                <div>
                    <h2 className="text-xl font-bold text-gray-800">Reporte de comprobantes</h2>
                    <p className="text-xs text-gray-400">{PER_PAGE} registros por página.</p>
                </div>
                <button
                    onClick={exportToExcel}
                    disabled={exportando || !data || data.comprobantes.length === 0}
                    className="flex items-center gap-2 bg-green-600 hover:bg-green-700 disabled:bg-gray-300 text-white px-4 py-2 rounded-lg transition-all text-sm font-semibold shadow-sm"
                >
                    {exportando ? (
                        <div className="animate-spin rounded-full h-4 w-4 border-2 border-white border-t-transparent"></div>
                    ) : (
                        <IoDownloadOutline size={20} />
                    )}
                    {exportando ? 'Exportando...' : 'Excel'}
                </button>
            </div>

            {/* RESUMEN POR TIPO DE PAGO: suma TODOS los registros filtrados, no solo la pagina actual */}
            {data && data.comprobantes.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="bg-gray-50 border border-gray-200 rounded-lg p-3">
                        <span className="block text-[10px] text-gray-400 font-bold uppercase tracking-wider">Efectivo</span>
                        <span className="text-lg font-bold text-gray-800">{currencyFormat(data.totalEfectivo)}</span>
                    </div>
                    <div className="bg-gray-50 border border-gray-200 rounded-lg p-3">
                        <span className="block text-[10px] text-gray-400 font-bold uppercase tracking-wider">Tarjeta</span>
                        <span className="text-lg font-bold text-gray-800">{currencyFormat(data.totalTarjeta)}</span>
                    </div>
                    <div className="bg-gray-50 border border-gray-200 rounded-lg p-3">
                        <span className="block text-[10px] text-gray-400 font-bold uppercase tracking-wider">Yape</span>
                        <span className="text-lg font-bold text-gray-800">{currencyFormat(data.totalYape)}</span>
                    </div>
                    <div className="bg-blue-50 border border-blue-200 rounded-lg p-3">
                        <span className="block text-[10px] text-blue-500 font-bold uppercase tracking-wider">Total general</span>
                        <span className="text-lg font-bold text-blue-700">{currencyFormat(data.totalGeneral)}</span>
                    </div>
                </div>
            )}

            {/* FILTROS: todo en una sola fila compacta que se envuelve en pantallas chicas */}
            <div className="flex flex-wrap items-end gap-3 pb-4 border-b border-gray-200">
                <div className="flex flex-col gap-1">
                    <label htmlFor="fechaInicio" className="text-[10px] text-gray-400 font-bold uppercase">Fecha inicio</label>
                    <input
                        id="fechaInicio"
                        type="date"
                        className="border px-3 py-2 rounded-md shadow-sm text-sm focus:outline-none focus:ring-1 focus:ring-blue-500"
                        value={fechaInicio}
                        onChange={(e) => setFechaInicio(e.target.value)}
                    />
                </div>
                <div className="flex flex-col gap-1">
                    <label htmlFor="fechaFin" className="text-[10px] text-gray-400 font-bold uppercase">Fecha fin</label>
                    <input
                        id="fechaFin"
                        type="date"
                        className="border px-3 py-2 rounded-md shadow-sm text-sm focus:outline-none focus:ring-1 focus:ring-blue-500"
                        value={fechaFin}
                        onChange={(e) => setFechaFin(e.target.value)}
                    />
                </div>
                <div className="flex flex-col gap-1">
                    <label htmlFor="ruc" className="text-[10px] text-gray-400 font-bold uppercase">Ruc</label>
                    <input
                        id="ruc"
                        type="text"
                        maxLength={11}
                        placeholder="RUC del cliente"
                        className="border px-3 py-2 rounded-md shadow-sm text-sm focus:outline-none focus:ring-1 focus:ring-blue-500 w-36"
                        value={ruc}
                        onChange={(e) => setRuc(e.target.value)}
                    />
                </div>

                {/* Chips de tipo de comprobante: mismo lenguaje visual que TipoComprobanteSelector */}
                <div className="flex flex-wrap gap-2 sm:ml-auto">
                    {TIPOS_COMPROBANTE.map((item) => {
                        const activo = comprobantes[item.key];
                        return (
                            <button
                                key={item.key}
                                type="button"
                                onClick={() => handleToggle(item.key)}
                                className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                                    activo
                                        ? 'border-blue-600 bg-blue-600 text-white'
                                        : 'border-gray-300 bg-white text-gray-600 hover:border-blue-400'
                                }`}
                            >
                                {item.label}
                            </button>
                        );
                    })}
                </div>
            </div>

            {/* TABLA: table-fixed + colgroup para que siempre entre sin scroll horizontal */}
            <div className="relative border rounded-xl overflow-hidden">
                {/* Spinner de carga superpuesto */}
                {(isLoading || isValidating) && (
                    <div className="absolute inset-0 bg-white/60 backdrop-blur-[1px] flex justify-center items-center z-10">
                        <div className="animate-spin rounded-full h-8 w-8 border-blue-600 border-b-2"></div>
                    </div>
                )}

                <table className="w-full table-fixed">
                    <colgroup>
                        <col className="w-[13%]" />  {/* Fecha */}
                        <col className="w-[10%]" />  {/* Comprobante */}
                        <col className="w-[18%]" />  {/* Cliente */}
                        <col className="w-[8%]" />   {/* Placa */}
                        <col className="w-[7%]" />   {/* Isla */}
                        <col className="w-[7%]" />   {/* Cantidad */}
                        <col className="w-[8%]" />   {/* Precio */}
                        <col className="w-[11%]" />  {/* Usuario */}
                        <col className="w-[7%]" />   {/* PDF */}
                        <col className="w-[11%]" />  {/* Total */}
                    </colgroup>
                    <thead className="bg-gray-50">
                        <tr>
                            <th className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">Fecha</th>
                            <th className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">Comprobante</th>
                            <th className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">Cliente</th>
                            <th className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">Placa</th>
                            <th className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">Isla</th>
                            <th className="px-4 py-3 text-right text-xs font-bold text-gray-500 uppercase tracking-wider">Cant.</th>
                            <th className="px-4 py-3 text-right text-xs font-bold text-gray-500 uppercase tracking-wider">Precio</th>
                            <th className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">Usuario</th>
                            <th className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">PDF</th>
                            <th className="px-4 py-3 text-right text-xs font-bold text-gray-500 uppercase tracking-wider">Total</th>
                        </tr>
                    </thead>
                    <tbody className="bg-white divide-y divide-gray-200">
                        {data && data.comprobantes.length > 0 ? (
                            data.comprobantes.map((item) => (
                                <tr key={item.id} className="hover:bg-blue-50/50 transition-colors">
                                    <td className="px-4 py-3 truncate text-sm text-gray-600">{toLocaleShow(item.fecha)}</td>
                                    <td className="px-4 py-3 truncate text-sm font-medium text-gray-900">
                                        {item.comprobante}
                                        {item.reemitida_en && (
                                            <div className="truncate text-xs font-semibold text-red-700" title={`Reemitida en ${item.reemitida_en}`}>Reemitida en {item.reemitida_en}</div>
                                        )}
                                    </td>
                                    <td className="px-4 py-3 truncate text-sm text-gray-600" title={item.receptor}>{item.receptor}</td>
                                    <td className="px-4 py-3 truncate text-sm text-gray-600" title={item.placa || ''}>{item.placa || '-'}</td>
                                    <td className="px-4 py-3 truncate text-sm text-gray-600">{item.isla || '-'}</td>
                                    <td className="px-4 py-3 truncate text-sm text-right text-gray-600">{item.cantidad ? item.cantidad.toFixed(3) : '-'}</td>
                                    <td className="px-4 py-3 truncate text-sm text-right text-gray-600">{item.precio_producto != null ? currencyFormat(item.precio_producto) : '-'}</td>
                                    <td className="px-4 py-3 truncate text-sm text-gray-600">{item.usuario}</td>
                                    <td className="px-4 py-3 truncate text-sm text-gray-600">
                                        {/* /api/comprobante/[id] genera el PDF al vuelo (o sirve el cacheado): a
                                            diferencia de item.url, no depende de que el envio a SUNAT/MiFact haya
                                            terminado, asi que siempre esta disponible (igual que en /historic) */}
                                        <a href={`/api/comprobante/${item.id}`} target="_blank" rel="noopener noreferrer" className="bg-blue-500 hover:bg-blue-700 text-white font-bold py-1 px-3 rounded text-xs">PDF</a>
                                    </td>
                                    <td className="px-4 py-3 truncate text-sm text-right font-semibold text-gray-900">{currencyFormat(item.total)}</td>
                                </tr>
                            ))
                        ) : (
                            <tr>
                                <td colSpan={10} className="px-6 py-10 text-center text-sm text-gray-400">
                                    No se encontraron registros con los criterios seleccionados.
                                </td>
                            </tr>
                        )}
                    </tbody>
                    {/* Fila de Totales: suma TODOS los registros filtrados, no solo la pagina actual */}
                    {data && data.comprobantes.length > 0 && (
                        <tfoot className="bg-gray-100 font-bold border-t-2 border-gray-300">
                            <tr>
                                <td colSpan={9} className="px-4 py-3 text-sm text-gray-900 uppercase">Total General</td>
                                <td className="px-4 py-3 text-sm text-right text-blue-700">{currencyFormat(data.totalGeneral)}</td>
                            </tr>
                        </tfoot>
                    )}
                </table>
            </div>

            {/* PAGINACIÓN */}
            {data && data.pageNumbers.length > 1 && (
                <div className="flex items-center justify-center gap-1 flex-wrap">
                    <button
                        onClick={() => setPage(p => Math.max(1, p - 1))}
                        disabled={page === 1}
                        className="px-3 py-1.5 rounded-md text-sm font-semibold text-gray-600 border border-gray-300 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-100"
                    >
                        Anterior
                    </button>
                    {paginasVisibles(page, data.pageNumbers.length).map((item, idx) => (
                        item === '...' ? (
                            <span key={`ellipsis-${idx}`} className="px-2 text-gray-400 text-sm">…</span>
                        ) : (
                            <button
                                key={item}
                                onClick={() => setPage(item)}
                                className={`px-3 py-1.5 rounded-md text-sm font-semibold transition-colors ${
                                    page === item
                                        ? 'bg-blue-600 text-white'
                                        : 'text-gray-600 hover:bg-gray-100'
                                }`}
                            >
                                {item}
                            </button>
                        )
                    ))}
                    <button
                        onClick={() => setPage(p => Math.min(data.pageNumbers.length, p + 1))}
                        disabled={page === data.pageNumbers.length}
                        className="px-3 py-1.5 rounded-md text-sm font-semibold text-gray-600 border border-gray-300 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-100"
                    >
                        Siguiente
                    </button>
                </div>
            )}
        </div>
    );
};
