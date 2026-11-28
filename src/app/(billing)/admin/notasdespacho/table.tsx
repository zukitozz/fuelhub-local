"use client"

import { IComprobanteAdmin } from "@/interfaces";
import { currencyFormat, toIsoString } from "@/utils/formats";

interface TableProps {
  comprobantes: IComprobanteAdmin[];
  selectedNotas: number[];
  handleSelectNota: ( value: number ) => void;
  rucFilter: string;
  setRucFilter: ( value: string ) => void;
  fechaInicio: string;
  setFechaInicio: ( value: string ) => void;
  fechaFin: string;
  setFechaFin: ( value: string ) => void;
  // Placa corregida por nota (id -> placa). Solo se edita en las notas seleccionadas.
  placasEditadas: Record<number, string>;
  setPlaca: ( id: number, value: string ) => void;
  // Suma de las notas que quedaron tras los filtros
  totalFiltradas: number;
  // Productos de las notas filtradas y los ids de las notas que son solo de ese producto
  productos: { producto: string; ids: number[] }[];
  // La seleccion masiva solo se permite cuando las notas filtradas son de un solo cliente (una factura es de un RUC)
  seleccionPorClienteUnico: boolean;
  // Reemplaza la seleccion actual por estos ids
  seleccionarNotas: ( ids: number[] ) => void;
}

export const NotasDespachoTable = ({ comprobantes, handleSelectNota, selectedNotas, rucFilter, setRucFilter,
    fechaInicio, setFechaInicio, fechaFin, setFechaFin, placasEditadas, setPlaca,
    totalFiltradas, productos, seleccionPorClienteUnico, seleccionarNotas }: TableProps) => {

    const idsFiltrados = comprobantes.map(c => c.id || 0).filter(Boolean);
    const botonClase = (activo: boolean) =>
      `px-3 py-1.5 rounded-md border-2 text-xs font-bold transition-colors ${
        activo ? 'border-blue-600 bg-blue-600 text-white' : 'border-blue-600 bg-white text-blue-700 hover:bg-blue-50'
      } disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-white`;
    const sonLaSeleccion = (ids: number[]) =>
      ids.length > 0 && ids.length === selectedNotas.length && ids.every(id => selectedNotas.includes(id));

    return (
     <div className="lg:col-span-2 bg-white rounded-xl shadow-sm border border-gray-100 p-4">
          {/* Filtros en una sola fila: el RUC ocupa el espacio sobrante y las fechas
              conservan su ancho, alineados por la base */}
          <div className="mb-4 flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1 flex-1 min-w-[200px]">
              <label htmlFor="rucFilter" className="text-[11px] font-bold text-gray-500 uppercase tracking-wide">Cliente</label>
              <input
                id="rucFilter"
                type="text"
                placeholder="Buscar por RUC..."
                className="w-full p-2 border rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                value={rucFilter}
                onChange={(e) => setRucFilter(e.target.value)}
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="fechaInicio" className="text-[11px] font-bold text-gray-500 uppercase tracking-wide">Desde</label>
              <input
                id="fechaInicio"
                type="date"
                className="p-2 border rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                value={fechaInicio}
                max={fechaFin || undefined}
                onChange={(e) => setFechaInicio(e.target.value)}
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="fechaFin" className="text-[11px] font-bold text-gray-500 uppercase tracking-wide">Hasta</label>
              <input
                id="fechaFin"
                type="date"
                className="p-2 border rounded-lg text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                value={fechaFin}
                min={fechaInicio || undefined}
                onChange={(e) => setFechaFin(e.target.value)}
              />
            </div>
          </div>

          {/* Cantidad de notas que quedaron despues de aplicar los filtros */}
          <p className="mb-3 text-sm text-gray-600">
            <strong className="text-slate-800">{comprobantes.length}</strong> {comprobantes.length === 1 ? 'nota de despacho' : 'notas de despacho'}
            {' '}· <strong className="text-slate-800">{currencyFormat(totalFiltradas)}</strong>
          </p>

          {/* Seleccion masiva: todas las filtradas o solo las de un producto (GLP, diésel, etc.) */}
          {comprobantes.length > 0 && (
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wide">Seleccionar</span>
              <button type="button" disabled={!seleccionPorClienteUnico} onClick={() => seleccionarNotas(idsFiltrados)}
                className={botonClase(sonLaSeleccion(idsFiltrados))}>
                Todas ({idsFiltrados.length})
              </button>
              {productos.map(({ producto, ids }) => (
                <button key={producto} type="button" disabled={!seleccionPorClienteUnico} onClick={() => seleccionarNotas(ids)}
                  className={botonClase(sonLaSeleccion(ids))}>
                  Solo {producto} ({ids.length})
                </button>
              ))}
              <button type="button" disabled={selectedNotas.length === 0} onClick={() => seleccionarNotas([])}
                className="px-3 py-1.5 rounded-md border-2 border-gray-300 bg-white text-xs font-bold text-gray-600 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed">
                Limpiar
              </button>
              {!seleccionPorClienteUnico && (
                <span className="text-[11px] text-amber-700">Filtra por un solo cliente (RUC) para seleccionar en bloque: una factura es de un solo cliente.</span>
              )}
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left text-gray-500">
              <thead className="text-xs text-gray-700 uppercase bg-gray-50">
                <tr>
                  <th className="p-4">Selección</th>
                  <th className="p-4">Fecha</th>
                  <th className="p-4">Comprobante</th>
                  <th className="p-4">RUC / Razón Social</th>
                  <th className="p-4">Producto</th>
                  <th className="p-4">Placa</th>
                  <th className="p-4 text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {comprobantes.map((comprobante) => (
                    comprobante.id && (
                        <tr key={comprobante.id} className="border-b hover:bg-slate-50">
                            <td className="p-4 text-center">
                            <input 
                                type="checkbox" 
                                checked={selectedNotas.includes(comprobante.id)}
                                onChange={() => handleSelectNota(comprobante.id||0)}
                                className="w-4 h-4 text-blue-600 rounded focus:ring-blue-500"
                            />
                            </td>
                            <td className="p-4 font-semibold">{toIsoString(comprobante.fecha_hora)}</td>
                            <td className="p-4 font-medium text-gray-900">{comprobante.numeracion_comprobante}</td>
                            <td className="p-4">
                            <div className="font-bold text-xs text-gray-700">{comprobante.Receptor.numero_documento}</div>
                            <div className="text-xs text-gray-400 truncate max-w-[180px]">{comprobante.Receptor.razon_social}</div>
                            </td>
                            {/* Una nota suele traer un solo item, pero puede llevar varios */}
                            <td className="p-4 text-xs text-gray-700">
                              {comprobante.items?.map(item => item.descripcion).join(', ')}
                            </td>
                            <td className="p-4 font-medium text-gray-900">
                              {selectedNotas.includes(comprobante.id) ? (
                                <input
                                  type="text"
                                  aria-label={`Placa de ${comprobante.numeracion_comprobante}`}
                                  maxLength={10}
                                  className="w-24 px-2 py-1 border border-blue-300 bg-blue-50 rounded text-sm uppercase focus:ring-2 focus:ring-blue-500 outline-none"
                                  value={placasEditadas[comprobante.id] ?? comprobante.placa ?? ''}
                                  onChange={(e) => setPlaca(comprobante.id || 0, e.target.value)}
                                />
                              ) : (comprobante.placa)}
                            </td>
                            <td className="p-4 text-right font-semibold">{currencyFormat(comprobante.total)}</td>
                        </tr>                        
                    )
                ))}
              </tbody>
            </table>
          </div>
        </div>        
    );
}